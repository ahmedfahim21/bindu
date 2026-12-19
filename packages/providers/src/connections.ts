import { approvalHook, invocation, reportExecution, type RunContext } from "./approval-hook.js";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import type { Connection, DraftApproval, AppAction } from "@bindu/contracts";
import type { Continuation, Decision } from "./tool-router.js";
import { demoApp, extraApproval } from "./catalog.js";
import { ComposioClient, type AccountStatus } from "./composio.js";
import { FixtureStore, ProviderError } from "./store.js";

type Draft = { operationId: string; subject: string; body: string };
type Pending = { approval: DraftApproval; draft: Draft; runId?: string; continuation?: Continuation };
type Receipt = { result: string } | { action: AppAction; pending: Continuation } | { action: AppAction; external: RunContext };
type Account = {
  router?: { run: string; session: string; expires: number };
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

  constructor(private readonly store: FixtureStore, private readonly client?: ComposioClient, private readonly hook = approvalHook()) {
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
    delete account.router;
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

  /** Reuse the router for this turn only. A pending decision always retains its original session. */
  private async session(owner: string, account: Account, run: string, approvalTool?: string) {
    const cached = account.router;
    if (!approvalTool && cached?.run === run && cached.expires > Date.now()) return cached.session;
    const session = await this.client!.router.open(owner, account.connection.app, account.providerAccountId!, approvalTool);
    if (!approvalTool) {
      account.router = {run, session, expires: Date.now() + 15 * 60_000};
      await this.write(owner, account);
    }
    return session;
  }

  async search(owner: string, run: string, app: string, useCase: string) {
    const client = this.client;
    if (!client) throw new ProviderError(503, "Managed apps are disabled");
    return this.transaction(owner, async account => {
      if (account) await this.refresh(owner, account);
      if (!account?.providerAccountId || account.connection.status !== "connected") {
        throw new ProviderError(409, "Call connect_apps before searching this app.");
      }
      return client.router.search(await this.session(owner, account, run), app, useCase);
    }, app);
  }

  /** Forward one durable tool invocation and its optional user answer to Composio. */
  async execute(owner: string, slug: string, input: string, run: string, task: string, decision?: Decision, context?: RunContext, cancelled?: () => boolean) {
    const client = this.client;
    if (!client) throw new ProviderError(503, "Managed apps are disabled");
    const tool = await client.catalog.tool(slug);
    const app = await client.catalog.app(tool.toolkit.slug);
    const args = JSON.parse(input);
    if (!args || typeof args !== "object" || Array.isArray(args)) throw new ProviderError(400, "Expected a JSON object");
    return this.transaction(owner, async account => {
      const key = JSON.stringify([owner, run + "/" + task]);
      const receipt = await this.store.read<Receipt>("app-actions", key);
      if (receipt && "result" in receipt) return receipt;
      if (decision && !receipt) throw new ProviderError(409, "This approval has expired. Stop.");
      if (account) await this.refresh(owner, account);
      if (!account?.providerAccountId || account.connection.status !== "connected") {
        if (receipt) throw new ProviderError(409, "The connection changed. Ask again before retrying.");
        return {connect: app};
      }
      const action: AppAction = {app: app.slug, connectionId: account.connection.id, tool: slug,
        version: tool.version, preview: JSON.stringify(args, null, 2)};
      if (receipt) {
        const previous = receipt.action;
        if (previous.connectionId !== action.connectionId || previous.app !== action.app ||
            previous.version !== action.version || previous.tool !== action.tool || previous.preview !== action.preview) {
          throw new ProviderError(409, "The action changed. Ask again before retrying.");
        }
        if ("external" in receipt && (receipt.external.botId !== context?.botId || receipt.external.origin !== context.origin)) {
          throw new ProviderError(409, "Approval context changed. Stop.");
        }
        if (!decision) return {action, app, title: tool.name};
      }
      // An external review is staged locally before even the first /execute request.
      // Receipts from a different approval mode cannot authorize a new dispatch.
      const hook = this.hook;
      if (receipt && ("external" in receipt) !== !!hook) throw new ProviderError(409, "Approval policy changed. Stop.");
      if (hook) {
        if (!context) throw new ProviderError(409, "Missing approval context");
        if (!receipt) {
          await this.store.write("app-actions", key, {action, external:context});
          return {action, app, title:tool.name};
        }
        const call = invocation(owner, run, task, context, action);
        const declined = {result:"Action was not authorized. Do not retry."};
        if (decision !== "approve" || cancelled?.()) {
          await this.store.write("app-actions", key, declined);
          return declined;
        }
        const session = await this.session(owner, account, run, extraApproval(tool) ? slug : undefined);
        const uncertain = {result:"Outcome unknown. Do not retry. Ask the user to check the app."};
        await this.store.write("app-actions", key, uncertain);
        let permission;
        try {
          permission = await hook(call, {phase:"claim"});
        } catch (error) {
          console.error("ApprovalClaimFailed", call.invocationId, error instanceof Error ? error.name : "unknown");
          permission = "deny";
        }
        if (permission !== "allow") {
          await this.store.write("app-actions", key, declined);
          return declined;
        }
        if (cancelled?.()) {
          await this.store.write("app-actions", key, declined);
          await reportExecution(hook, call, "failed");
          return declined;
        }
        try {
          let response = await client.router.execute(session, slug, args);
          // Composio may require a second exchange to finish this same invocation.
          if (response.pending && !cancelled?.()) {
            response = await client.router.execute(session, slug, args, {pending:response.pending, decision:"approve"});
          }
          const result = response.pending ? declined.result :
            response.result ?? JSON.stringify({untrustedAppData:response.data}).slice(0,24000);
          await this.store.write("app-actions", key, {result});
          await reportExecution(hook, call, response.pending ? "failed" : response.result ? "unknown" : "executed");
          return {result};
        } catch (error) {
          console.error("ManagedExecutionFailed", call.invocationId, error instanceof Error ? error.name : "unknown");
          await reportExecution(hook, call, "unknown");
          return uncertain;
        }
      }
      if (receipt && "external" in receipt) throw new ProviderError(409, "External approval required.");
      const session = receipt?.pending.session ?? await this.session(owner, account, run, extraApproval(tool) ? slug : undefined);
      // Composio pauses changes on the first call. Journal the answer before dispatch to prevent
      // duplicate writes on recovery, without copying ordinary read results to the provider volume.
      const uncertain = {result: decision === "deny" ? "User declined. Do not retry." :
        "Outcome unknown. Do not retry. Ask the user to check the app."};
      if (decision) await this.store.write("app-actions", key, uncertain);
      try {
        const response = await client.router.execute(session, slug, args,
          receipt && decision ? {pending: receipt.pending, decision} : undefined);
        if (response.pending) {
          await this.store.write("app-actions", key, {action, pending: response.pending});
          return {action, app, title: tool.name};
        }
        const result = response.result ?? JSON.stringify({untrustedAppData: response.data}).slice(0, 24000);
        if (decision) await this.store.write("app-actions", key, {result});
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
    if (this.hook) throw new ProviderError(403, "Use a managed app run for externally reviewed drafts.");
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
      let continuation: Continuation | undefined;
      if (this.client && current.providerAccountId) {
        continuation = (await this.client.draft(ownerId, current.providerAccountId, draft)).pending;
        if (!continuation) throw new ProviderError(503, "Gmail did not request approval.");
      }
      current.pending.push({ approval, draft: { ...draft }, runId, continuation });
      await this.write(ownerId, current);
      return approval;
    });
  }

  /** Persist uncertainty before a non-idempotent upstream call, including crashes after it commits. */
  async respondApproval(ownerId: string, approvalId: string, decision: "approve" | "deny", runId?: string): Promise<DraftApproval> {
    if (this.hook) throw new ProviderError(403, "Use a managed app run for externally reviewed drafts.");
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
        if (pending.continuation && this.client && account.providerAccountId) {
          await this.client.draft(ownerId, account.providerAccountId, pending.draft,
            {pending: pending.continuation, decision}).catch(() => {});
        }
      } else {
        try { await this.requireConnection(ownerId, account, approval.connectionId); }
        catch (error) {
          if (runId && pending.approval.status === "stale") return approval;
          throw error;
        }
        if (this.client && account.providerAccountId) {
          approval.status = "uncertain";
          await this.write(ownerId, account);
          try {
            // A card created before the session migration has no continuation yet.
            const token = pending.continuation ?? (await this.client.draft(ownerId, account.providerAccountId, pending.draft)).pending;
            if (!token) return approval;
            const result = await this.client.draft(ownerId, account.providerAccountId, pending.draft, {pending: token, decision});
            if (!result.data) return approval;
          } catch { return approval; }
        } else {
          account.drafts.push(pending.draft);
        }
        approval.status = "approved";
      }
      delete pending.continuation;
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
