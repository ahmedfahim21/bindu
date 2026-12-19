import type { ManagedApp } from "@bindu/contracts";
import { ProviderError } from "./store.js";

type Toolkit = {
  slug: string;
  name: string;
  composio_managed_auth_schemes?: string[];
  meta: { description: string; categories: { name: string }[]; tools_count: number };
};
export type Tool = {
  slug: string;
  name: string;
  description: string;
  tags: string[];
  toolkit: { slug: string };
  input_parameters: unknown;
  version: string;
  is_deprecated?: boolean;
};
type Page<T> = { items: T[]; next_cursor?: string };
type Request = <T>(path: string, method?: string, body?: unknown) => Promise<T>;

export const demoApp: ManagedApp = {
  slug: "fixture-inbox", name: "Demo inbox", description: "Read sample messages and draft replies.", categories: ["email"],
};

/** Serve only a complete, managed OAuth directory. Never treat project tools as public catalog entries. */
export class Catalog {
  private cache?: { apps: ManagedApp[]; until: number };
  private loading?: Promise<ManagedApp[]>;

  constructor(private readonly request: Request) {}

  async apps() {
    if (this.cache && this.cache.until > Date.now()) return this.cache.apps;
    this.loading ??= this.load().finally(() => { this.loading = undefined; });
    return this.loading;
  }

  private async load() {
    const apps = new Map<string, ManagedApp>();
    const query = new URLSearchParams({limit: "1000", managed_by: "composio"});
    do {
      const page = await this.request<Page<Toolkit>>("/toolkits?" + query);
      for (const item of page.items) {
        if (!item.composio_managed_auth_schemes?.some(scheme => scheme === "OAUTH2" || scheme === "OAUTH1") ||
            !item.meta.tools_count || !/^[a-z0-9_-]+$/.test(item.slug)) continue;
        apps.set(item.slug, {slug: item.slug, name: item.name, description: item.meta.description,
          categories: item.meta.categories.map(category => category.name)});
      }
      if (!page.next_cursor) break;
      query.set("cursor", page.next_cursor);
    } while (true);
    if (!apps.size) throw new ProviderError(503, "No managed apps available");
    this.cache = { apps: [...apps.values()], until: Date.now() + 3600_000 };
    return this.cache.apps;
  }

  /** Resolve human names and provider slugs without letting a model choose an endpoint. */
  async app(value: string) {
    const normalize = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, "");
    const app = (await this.apps()).find(item => item.slug === value ||
      normalize(item.name) === normalize(value) || normalize(item.slug) === normalize(value));
    if (!app) throw new ProviderError(400, "Unknown managed app. Search the app directory first.");
    return app;
  }

  async search(app: string, search: string) {
    const query = new URLSearchParams({toolkit_slug: app, limit: "30"});
    if (search) query.set("search", search);
    // Some finance toolkits return only writes on their first unfiltered page.
    if (readOnlyApps.has(app)) query.set("tags", "readOnlyHint");
    const page = await this.request<Page<Tool>>("/tools?" + query);
    return page.items.filter(tool => tool.toolkit.slug === app && permission(tool) !== "blocked")
      .map(tool => ({tool: tool.slug, name: tool.name, permission: permission(tool)}));
  }

  async tool(slug: string) {
    if (!/^[A-Z0-9_]+$/.test(slug)) throw new ProviderError(400, "Invalid tool");
    const tool = await this.request<Tool>("/tools/" + slug);
    if (tool.slug !== slug || !tool.version || permission(tool) === "blocked") {
      throw new ProviderError(403, "This action is unavailable in Bindu.");
    }
    await this.app(tool.toolkit.slug);
    return tool;
  }
}

const readOnlyApps = new Set([
  "stripe", "square", "quickbooks", "ynab", "freeagent", "moneybird", "freshbooks",
  "zoho_books", "zoho_billing", "splitwise", "googleads", "metaads", "tiktok_ads", "pinterest_ads", "reddit_ads",
]);
const restricted = /(?:^|_)(DELETE|PURGE|DESTROY|DROP|TRASH|TRANSFER|PAY|PAYOUTS?|REFUND|CHARGE|EXECUTE|PROXY|RAW|SQL|SHELL|EVAL|WEBHOOK|TOKENS?|SECRETS?|CREDENTIALS?|PASSWORD|API_KEY|RUN_COMMAND|HTTP_REQUEST|API_REQUEST|CUSTOM_REQUEST)(?:_|$)/;
const change = /(?:^|_)(CREATE|UPDATE|INSERT|MODIFY|PATCH|PUT|PUBLISH|UPLOAD|SEND|INVITE|ADD|SET|REMOVE|MOVE|ARCHIVE|APPEND|POST|WRITE|REVOKE|CANCEL)(?:_|$)/;

/** Some actions, including Stripe report creation, carry a read hint despite a write verb. */
export function permission(tool: Pick<Tool, "slug" | "toolkit" | "tags" | "is_deprecated">) {
  const tags = new Set(tool.tags);
  if (tool.is_deprecated || tags.has("destructiveHint") || restricted.test(tool.slug)) return "blocked";
  if (tags.has("createHint") || tags.has("updateHint") || (tags.has("readOnlyHint") && change.test(tool.slug))) {
    if (readOnlyApps.has(tool.toolkit.slug) || /_(PAYMENTS?|BILLING|PAYOUTS?)_/.test(tool.slug)) return "blocked";
    return "approval";
  }
  return tags.has("readOnlyHint") ? "read" : "blocked";
}
