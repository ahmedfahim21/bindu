import { ToolRouter, type Continuation, type Decision } from "./tool-router.js";
import { Catalog } from "./catalog.js";
import { ProviderError } from "./store.js";

export type AccountStatus = "pending" | "connected" | "revoked";
type InboxMessage = { subject: string; body: string };
type ConnectedAccount = {
  id?: string;
  status?: string;
  is_disabled?: boolean;
  toolkit?: { slug?: string };
  auth_config?: { is_disabled?: boolean };
};

const api = "https://backend.composio.dev/api/v3.1";
const connectHosts = new Set(["app.composio.dev", "connect.composio.dev"]);

/** Server-only Composio client. The legacy Gmail preview and draft endpoints stay scoped to Gmail. */
export class ComposioClient {
  readonly router = new ToolRouter(this.request.bind(this));
  readonly catalog = new Catalog(this.request.bind(this));
  constructor(private readonly apiKey: string, private readonly fetcher = fetch) {}

  private async request<T>(path: string, method = "GET", body?: unknown): Promise<T> {
    let response: Response;
    try {
      response = await this.fetcher(api + path, {
        method,
        headers: { "x-api-key": this.apiKey, "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
        redirect: "error",
        signal: AbortSignal.timeout(12_000),
      });
    } catch {
      throw new ProviderError(503, "Composio is unavailable");
    }
    if (!response.ok) throw new ProviderError(503, "Composio rejected the request");
    if (response.status === 204) return undefined as T;
    try { return await response.json() as T; }
    catch { throw new ProviderError(503, "Composio returned an unexpected response"); }
  }

  /** Authenticate the provider from a session tied to Bindu's verified owner ID. */
  async startConnection(ownerId: string, app = "gmail") {
    const session = await this.request<{ session_id?: string }>("/tool_router/session", "POST", {
      user_id: ownerId,
      toolkits: { enable: [app] },
      instant: false,
      workbench: { enable: false },
    });
    if (!session.session_id) throw new ProviderError(503, "Composio did not create a session");
    const attempt = await this.request<{ connected_account_id?: string; redirect_url?: string }>(
      "/tool_router/session/" + encodeURIComponent(session.session_id) + "/link", "POST", { toolkit: app },
    );
    if (!attempt.connected_account_id || !attempt.redirect_url) {
      throw new ProviderError(503, "Composio did not create a Connect Link");
    }
    const link = URL.canParse(attempt.redirect_url) ? new URL(attempt.redirect_url) : undefined;
    if (!link || link.protocol !== "https:" || link.username || link.password || !connectHosts.has(link.host)) {
      throw new ProviderError(503, "Composio returned an invalid Connect Link");
    }
    return { providerAccountId: attempt.connected_account_id, connectLink: link.href };
  }

  /** Fetch private state in pages when the directory or a task needs several connections. */
  async statuses(ownerId: string) {
    const query = new URLSearchParams({user_ids: ownerId, account_type:"PRIVATE", limit:"100"});
    const statuses = new Map<string, {app: string; status: AccountStatus}>();
    do {
      const page = await this.request<{items: ConnectedAccount[]; next_cursor?: string}>("/connected_accounts?" + query);
      if (!Array.isArray(page.items)) throw new ProviderError(503, "Composio returned an invalid account list");
      for (const item of page.items) {
        if (item.id && item.toolkit?.slug) statuses.set(item.id, {app:item.toolkit.slug, status:this.state(item)});
      }
      if (!page.next_cursor) return statuses;
      query.set("cursor",page.next_cursor);
    } while (true);
  }

  /** Require the stored attempt ID under a server-derived identity and private account scope. */
  async status(ownerId: string, accountId: string, app = "gmail"): Promise<AccountStatus | undefined> {
    const params = new URLSearchParams({ user_ids: ownerId, connected_account_ids: accountId, toolkit_slugs: app, account_type: "PRIVATE" });
    const result = await this.request<{ items: ConnectedAccount[] }>("/connected_accounts?" + params);
    if (!Array.isArray(result.items)) throw new ProviderError(503, "Composio returned an invalid account list");
    const account = result.items.find(item => item.id === accountId && item.toolkit?.slug === app);
    return account && this.state(account);
  }

  private state(account: ConnectedAccount): AccountStatus {
    if (account.is_disabled !== false || account.auth_config?.is_disabled !== false) return "revoked";
    if (account.status === "ACTIVE") return "connected";
    if (account.status === "INITIATED" || account.status === "INITIALIZING") return "pending";
    return "revoked";
  }

  async revoke(ownerId: string, accountId: string, app = "gmail") {
    if (await this.status(ownerId, accountId, app) === "connected") {
      await this.request("/connected_accounts/" + encodeURIComponent(accountId) + "/revoke", "POST");
    }
  }

  /** Keep the older preview endpoint bounded and exclude message payloads and attachments. */
  async read(ownerId: string, accountId: string): Promise<InboxMessage[]> {
    const session = await this.router.open(ownerId, "gmail", accountId);
    const response = await this.router.execute(session, "GMAIL_FETCH_EMAILS", {
      label_ids: ["INBOX"], max_results: 5, include_payload: false,
    });
    const data = response.data as {messages?: {subject?: string; preview?: {body?: string}; messageText?: string}[]};
    if (!Array.isArray(data?.messages)) throw new ProviderError(503, "Gmail could not load the inbox.");
    return data.messages.slice(0, 5).map(message => ({
      subject: message.subject?.slice(0, 512) || "(No subject)",
      body: (message.preview?.body || message.messageText || "").slice(0, 500),
    }));
  }

  /** Legacy Gmail cards use the same managed approval as actions requested in chat. */
  async draft(owner: string, account: string, draft: InboxMessage, reply?: {pending: Continuation; decision: Decision}) {
    const tool = "GMAIL_CREATE_EMAIL_DRAFT";
    const session = reply?.pending.session ?? await this.router.open(owner, "gmail", account, tool);
    return this.router.execute(session, tool, {subject: draft.subject, body: draft.body, is_html: false}, reply);
  }
}
