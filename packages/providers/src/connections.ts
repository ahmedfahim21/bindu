import { randomUUID } from "node:crypto";
import { join } from "node:path";
import type { Connection, DraftApproval, AppAction } from "@bindu/contracts";
import { demoApp, permission } from "./catalog.js";
import { ComposioClient, type AccountStatus } from "./composio.js";
import { FixtureStore, ProviderError } from "./store.js";

type Draft = { operationId: string; subject: string; body: string };
type Pending = { approval: DraftApproval; draft: Draft; runId?: string };
type Account = {
  connection: Connection;
  providerAccountId?: string;
  attemptExpiresAt?: number;
  pending: Pending[];
  drafts: Draft[];
};

function draftInput(draft: Draft) {
  if (!draft.operationId || draft.operationId.length > 128 || !draft.subject.trim() || draft.subject.length > 512 ||
      /[\r\n\0]/.test(draft.subject) || typeof draft.body !== "string" || draft.body.length > 10_000) {
    throw new ProviderError(400, "Invalid draft");
  }
}

/** Per-owner brokerage shared by the API and native runner on the single host. */
export class ConnectionService {
  private readonly queues = new Map<string, Promise<unknown>>();
  private readonly namespace: string;

  constructor(private readonly store: FixtureStore, private readonly client?: ComposioClient) {
    this.namespace = client ? "managed-accounts" : "accounts";
  }

  get catalog() { return this.client?.catalog; }

  async apps() { return this.catalog?.apps() ?? [demoApp]; }

  /** Adopt the original Gmail record lazily so existing links and draft decisions survive rollout. */
  private async accounts(owner: string) {
    const saved = await this.store.read<Account[] | Account>(this.namespace, owner);
    if (Array.isArray(saved)) return saved;
    const old = saved ?? (this.client && await this.store.read<Account>("gmail-accounts", owner));
    return old ? [old] : [];
  }

  /** A per-owner serialized transaction avoids racing approval and revoke/reconnect. */
  private transaction<T>(ownerId: string, task: (account: Account | undefined, all: Account[]) => Promise<T>, app = this.client ? "gmail" : "fixture-inbox"): Promise<T> {
    const result = (this.queues.get(ownerId) ?? Promise.resolve()).then(async () => {
      const all = await this.accounts(ownerId);
      return task(all.find(row => row.connection.app === app), all);
    });
    const settled = result.catch(() => {});
    this.queues.set(ownerId, settled);
    void settled.then(() => { if (this.queues.get(ownerId) === settled) this.queues.delete(ownerId); });
    return result;
  }

  private async write(ownerId: string, account: Account) {
    const all = await this.accounts(ownerId);
    await this.store.write(this.namespace, ownerId, [...all.filter(row => row.connection.app !== account.connection.app), account]);
  }

  private markRevoked(account: Account) {
    account.connection.status = "revoked";
    delete account.connection.connectLink;
    for (const pending of account.pending) {
      if (pending.approval.status === "pending") pending.approval.status = "stale";
    }
  }

  private async refresh(ownerId: string, account: Account) {
    if (!this.client || !account.providerAccountId || account.connection.status === "revoked") return;
    const observed = await this.client.status(ownerId, account.providerAccountId, account.connection.app);
    if (this.updateStatus(account, observed)) await this.write(ownerId, account);
  }

  private updateStatus(account: Account, observed: AccountStatus | undefined) {
    if (observed === "connected") {
      if (account.connection.status === "connected") return false;
      account.connection.status = "connected";
      delete account.connection.connectLink;
    } else if (observed === "revoked" || account.connection.status === "connected" || Date.now() >= (account.attemptExpiresAt ?? 0)) {
      this.markRevoked(account);
    } else {
      return false;
    }
    return true;
  }

  async list(ownerId: string, apps?: string[]): Promise<Connection[]> {
    return this.transaction(ownerId, async (_, all) => {
      const selected = all.filter(row => !apps || apps.includes(row.connection.app));
      const live = selected.filter(row => row.connection.status !== "revoked" && row.providerAccountId);
      if (live.length === 1) await this.refresh(ownerId, live[0]);
      else if (this.client && live.length) {
        const statuses = await this.client.statuses(ownerId);
        let changed = false;
        for (const account of live) {
          const match = statuses.get(account.providerAccountId!);
          const observed = match?.app === account.connection.app ? match.status : undefined;
          if (this.updateStatus(account, observed)) changed = true;
        }
        if (changed) await this.store.write(this.namespace, ownerId, all);
      }
      return selected.map(row => row.connection);
    });
  }

  /** Only a user click can mint a link. Never return its URL to the model. */
  async connect(ownerId: string, slug?: string): Promise<Connection> {
    const app = slug === undefined ? (this.client ? "gmail" : demoApp.slug) :
      (await this.apps()).find(item => item.slug === slug)?.slug;
    if (!app) throw new ProviderError(400, "Unknown app");
    return this.transaction(ownerId, async account => {
      if (account) {
        await this.refresh(ownerId, account);
        if (account.connection.status !== "revoked") return account.connection;
      }
      const attempt = await this.client?.startConnection(ownerId, app);
      const connection: Connection = attempt
        ? { id: randomUUID(), app, status: "pending", connectLink: attempt.connectLink }
        : { id: randomUUID(), app: "fixture-inbox", status: "connected" };
      await this.write(ownerId, {
        connection, drafts: account?.drafts ?? [], pending: account?.pending ?? [],
        ...(attempt && { providerAccountId: attempt.providerAccountId, attemptExpiresAt: Date.now() + 15 * 60_000 }),
      });
      return connection;
    }, app);
  }

  private owned(account: Account | undefined, connectionId: string): Account {
    if (!account || account.connection.id !== connectionId) throw new ProviderError(404, "Connection not found");
    return account;
  }

  private async requireConnection(ownerId: string, account: Account | undefined, connectionId: string) {
    const current = this.owned(account, connectionId);
    await this.refresh(ownerId, current);
    if (current.connection.status !== "connected") throw new ProviderError(409, "Connect your inbox in Connections first");
    return current;
  }

  async revoke(ownerId: string, connectionId: string): Promise<Connection> {
    return this.transaction(ownerId, async (_, all) => {
      const current = this.owned(all.find(row => row.connection.id === connectionId), connectionId);
      if (current.providerAccountId) await this.client?.revoke(ownerId, current.providerAccountId, current.connection.app);
      this.markRevoked(current);
      await this.write(ownerId, current);
      return current.connection;
    });
  }

  /** Bind approved writes to the exact app account, arguments, version and durable tool invocation. */
  async execute(owner: string, slug: string, input: string, operation: string, approved?: AppAction) {
    const client = this.client;
    if (!client) throw new ProviderError(503, "Managed apps are disabled");
    const tool = await client.catalog.tool(slug);
    const app = await client.catalog.app(tool.toolkit.slug);
    const args = JSON.parse(input);
    if (!args || typeof args !== "object" || Array.isArray(args)) throw new ProviderError(400, "Expected a JSON object");
    return this.transaction(owner, async account => {
      const receiptKey = JSON.stringify([owner, operation]);
      const receipt = await this.store.read<{result: string}>("app-actions", receiptKey);
      if (receipt) return receipt;
      if (account) await this.refresh(owner, account);
      if (!account?.providerAccountId || account.connection.status !== "connected") {
        if (approved) throw new ProviderError(409, "The connection changed. Ask again before retrying.");
        return {connect: app};
      }
      const action: AppAction = {app: app.slug, connectionId: account.connection.id, tool: slug,
        version: tool.version, preview: JSON.stringify(args, null, 2)};
      if (approved && (approved.connectionId !== action.connectionId || approved.app !== action.app ||
          approved.version !== action.version || approved.tool !== action.tool || approved.preview !== action.preview)) {
        throw new ProviderError(409, "The action changed. Ask again before retrying.");
      }
      const write = permission(tool) === "approval";
      if (write && !approved) return {action, app, title: tool.name};
      if (!write) return {result: await client.execute(owner, account.providerAccountId, tool, args)};
      // Record uncertainty before dispatch. A replay after a lost response must never repeat a write.
      const uncertain = {result: "Outcome unknown. Do not retry. Ask the user to check the app."};
      await this.store.write("app-actions", receiptKey, uncertain);
      try {
        const result = await client.execute(owner, account.providerAccountId, tool, args);
        await this.store.write("app-actions", receiptKey, {result});
        return {result};
      } catch {
        return uncertain;
      }
    }, app.slug);
  }

  async read(ownerId: string, connectionId: string): Promise<{ messages: {subject: string; body: string}[]; drafts: Draft[] }> {
    return this.transaction(ownerId, async account => {
      const current = await this.requireConnection(ownerId, account, connectionId);
      const messages = this.client && current.providerAccountId
        ? await this.client.read(ownerId, current.providerAccountId)
        : [{ subject: "Welcome to the demo inbox", body: "This test message is not from an external account." }];
      return { messages, drafts: current.drafts };
    });
  }

  /** Operation IDs deduplicate staging of a draft across a durable model retry. */
  async requestDraft(ownerId: string, connectionId: string, draft: Draft, runId?: string): Promise<DraftApproval> {
    draftInput(draft);
    return this.transaction(ownerId, async account => {
      const current = await this.requireConnection(ownerId, account, connectionId);
      const existing = current.pending.find(p => p.approval.operationId === draft.operationId);
      if (existing) {
        if (existing.draft.subject !== draft.subject || existing.draft.body !== draft.body ||
            existing.approval.connectionId !== connectionId || existing.runId !== runId) {
          throw new ProviderError(409, "Operation ID already used with a different payload");
        }
        return existing.approval;
      }
      const approval: DraftApproval = {
        id: randomUUID(), connectionId, operationId: draft.operationId,
        summary: "Create draft: " + draft.subject, status: "pending",
      };
      current.pending.push({ approval, draft: { ...draft }, runId });
      await this.write(ownerId, current);
      return approval;
    });
  }

  /** Persist uncertainty before a non-idempotent upstream call, including crashes after it commits. */
  async respondApproval(ownerId: string, approvalId: string, decision: "approve" | "deny", runId?: string): Promise<DraftApproval> {
    return this.transaction(ownerId, async account => {
      const pending = account?.pending.find(p => p.approval.id === approvalId && p.runId === runId);
      if (!account || !pending) throw new ProviderError(404, "Approval not found");
      const approval = pending.approval;
      if (approval.status !== "pending") {
        if (runId && (approval.status === "uncertain" || approval.status === "stale" ||
            approval.status === (decision === "approve" ? "approved" : "denied"))) return approval;
        throw new ProviderError(409, "Approval no longer pending");
      }
      if (decision === "deny") {
        approval.status = "denied";
      } else {
        try { await this.requireConnection(ownerId, account, approval.connectionId); }
        catch (error) {
          if (runId && pending.approval.status === "stale") return approval;
          throw error;
        }
        if (this.client && account.providerAccountId) {
          approval.status = "uncertain";
          await this.write(ownerId, account);
          try { await this.client.createDraft(ownerId, account.providerAccountId, pending.draft); }
          catch { return approval; }
        } else {
          account.drafts.push(pending.draft);
        }
        approval.status = "approved";
      }
      await this.write(ownerId, account);
      return approval;
    });
  }
}

let configured: ConnectionService | undefined;
let fixture: ConnectionService | undefined;

/** Use one broker for HTTP and actor actions so both share the same approval queue. */
export function configuredConnections() {
  const directory = process.env.BINDU_PROVIDER_DATA_DIR ?? join(process.cwd(), ".rivet", "provider-data");
  if (process.env.BINDU_TOOL_PROVIDER === "fixture") return fixture ??= new ConnectionService(new FixtureStore(directory));
  if (process.env.BINDU_TOOL_PROVIDER !== "composio" || !process.env.COMPOSIO_API_KEY) return undefined;
  configured ??= new ConnectionService(new FixtureStore(directory), new ComposioClient(process.env.COMPOSIO_API_KEY));
  return configured;
}
