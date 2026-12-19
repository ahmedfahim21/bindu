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
export type Request = <T>(path: string, method?: string, body?: unknown) => Promise<T>;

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

  async tool(slug: string) {
    if (!/^[A-Z0-9_]+$/.test(slug)) throw new ProviderError(400, "Invalid tool");
    const tool = await this.request<Tool>("/tools/" + slug);
    if (tool.slug !== slug || !tool.version || !allowedTool(tool.toolkit.slug, slug) || tool.is_deprecated ||
        (billing.test(slug) && tool.tags.some(tag => tag === "createHint" || tag === "updateHint"))) {
      throw new ProviderError(403, "This action is unavailable in Bindu.");
    }
    await this.app(tool.toolkit.slug);
    return tool;
  }
}

export const readOnlyApps = new Set([
  "stripe", "square", "quickbooks", "ynab", "freeagent", "moneybird", "freshbooks",
  "zoho_books", "zoho_billing", "splitwise", "googleads", "metaads", "tiktok_ads", "pinterest_ads", "reddit_ads",
]);
const restricted = /(?:^|_)(DELETE|PURGE|DESTROY|DROP|TRASH|TRANSFER|PAY|PAYOUTS?|REFUND|CHARGE|EXECUTE|PROXY|RAW|SQL|SHELL|EVAL|WEBHOOK|TOKENS?|SECRETS?|CREDENTIALS?|PASSWORD|API_KEY|RUN_COMMAND|HTTP_REQUEST|API_REQUEST|CUSTOM_REQUEST)(?:_|$)/;
const billing = /_(PAYMENTS?|BILLING|PAYOUTS?)_/;
const change = /(?:^|_)(CREATE|UPDATE|INSERT|MODIFY|PATCH|PUT|PUBLISH|UPLOAD|SEND|INVITE|ADD|SET|REMOVE|MOVE|ARCHIVE|APPEND|POST|WRITE|REVOKE|CANCEL)(?:_|$)/;

/** Keep Bindu-specific restrictions on top of the session's hint filters. */
export function allowedTool(app: string, slug: string) {
  return !slug.startsWith("COMPOSIO_") && !restricted.test(slug) &&
    !(change.test(slug) && (readOnlyApps.has(app) || billing.test(slug)));
}

/** A few operations marked read-only still create resources. Require explicit approval for those slugs. */
export function extraApproval(tool: Tool) {
  return change.test(tool.slug) && !tool.tags.some(tag => tag === "createHint" || tag === "updateHint");
}
