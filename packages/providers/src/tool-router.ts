import { allowedTool, readOnlyApps, type Request } from "./catalog.js";
import { ProviderError } from "./store.js";

/** Private Composio continuation. Never include this in a tool result or chat event. */
export type Continuation = { session: string; requestId: string; state?: string };
export type Decision = "approve" | "deny";
type SessionConfig = {
  user_id: string;
  connected_accounts: Record<string, string[]>;
  toolkits: { enabled: string[] };
  tags: { enabled: string[]; disabled: string[]; require_approval?: string[] };
  tools?: Record<string, { require_approval?: string[] }>;
};
type Search = {
  success: boolean;
  results: { primary_tool_slugs?: string[]; related_tool_slugs?: string[]; recommended_plan_steps?: string[] }[];
  tool_schemas?: Record<string, { toolkit: string; description: string; input_schema?: unknown }>;
};
type Question = {
  type: string;
  mode: string;
  requested_schema?: { properties?: { decision?: { oneOf?: { const: string }[] } } };
};
type Execution =
  | { result_type: "input_required"; input_requests: Record<string, Question>; request_state?: string }
  | { result_type: "completed"; data: unknown }
  | { result_type: "blocked" | "failed" };

const endpoint = (session: string) => "/tool_router/session/" + encodeURIComponent(session);
const changes = ["createHint", "updateHint"];

/** Keep discovery and execution in one user-scoped session. Never expose administrative meta tools to Pi. */
export class ToolRouter {
  constructor(private readonly request: Request) {}

  async open(owner: string, app: string, account: string, approvalTool?: string) {
    const readOnly = readOnlyApps.has(app);
    const tags = readOnly
      ? { enable: ["readOnlyHint"], disable: ["destructiveHint", ...changes] }
      : { enable: ["readOnlyHint", ...changes], disable: ["destructiveHint"], require_approval: changes };
    const { session_id, config } = await this.request<{session_id: string; config: SessionConfig}>("/tool_router/session", "POST", {
      user_id: owner, toolkits: { enable: [app] }, connected_accounts: { [app]: [account] },
      instant: false, workbench: { enable: false }, manage_connections: { enable: false },
      execute: { enable_multi_execute: false }, tags,
      ...(approvalTool && { tools: { [app]: { require_approval: [approvalTool] } } }),
    });
    // The service can silently ignore unknown settings. Never send an action to a less restrictive session.
    const pinned = config?.connected_accounts?.[app];
    if (!session_id || config?.user_id !== owner || pinned?.length !== 1 || pinned[0] !== account ||
        config.toolkits?.enabled?.length !== 1 || config.toolkits.enabled[0] !== app ||
        !config.tags?.enabled?.length || !config.tags.enabled.every(tag => tags.enable.includes(tag)) ||
        !tags.disable.every(tag => config.tags.disabled?.includes(tag)) ||
        (!readOnly && !changes.every(tag => config.tags.require_approval?.includes(tag))) ||
        (approvalTool && !config.tools?.[app]?.require_approval?.includes(approvalTool))) {
      throw new ProviderError(503, "Composio did not confirm the app permissions.");
    }
    return session_id;
  }

  /** Only pass plan guidance and relevant schemas to the model. Connection details stay private. */
  async search(session: string, app: string, useCase: string) {
    const response = await this.request<Search>(endpoint(session) + "/search", "POST", {
      queries: [{use_case: useCase}],
    });
    const plan = response.results?.[0];
    if (!response.success || !plan) throw new ProviderError(502, "Composio could not find actions for this task.");
    const slugs = new Set([...(plan.primary_tool_slugs ?? []), ...(plan.related_tool_slugs ?? [])]);
    const tools = [];
    for (const slug of slugs) {
      const schema = response.tool_schemas?.[slug];
      if (schema?.toolkit?.toLowerCase() !== app || !allowedTool(app, slug)) continue;
      const parameters = schema.input_schema;
      tools.push({tool: slug, description: schema.description?.slice(0, 500),
        parameters: tools.length < 3 && JSON.stringify(parameters ?? {}).length <= 5000 ? parameters : undefined});
      if (tools.length === 10) break;
    }
    return {tools, steps: plan.recommended_plan_steps?.slice(0, 8).map(step => step.slice(0, 500))};
  }

  /** Composio decides whether a single call completes or needs an answer from the user. */
  async execute(session: string, tool: string, args: Record<string, unknown>,
    reply?: { pending: Continuation; decision: Decision }) {
    const response = await this.request<Execution>(endpoint(session) + "/execute", "POST", {
      tool_slug: tool, arguments: args,
      ...(reply && {
        request_state: reply.pending.state,
        input_responses: { [reply.pending.requestId]: { action: "accept", content: { decision: reply.decision } } },
      }),
    });
    if (reply?.decision === "deny") {
      return {result: response.result_type === "failed" || response.result_type === "blocked"
        ? "User declined. Do not retry." : "Denial not confirmed. Stop and check the app."};
    }
    if (response.result_type === "completed") {
      return {data: response.data};
    }
    if (response.result_type === "input_required" && !reply) {
      const entries = Object.entries(response.input_requests);
      const [id, input] = entries[0] ?? [];
      const choices = input?.requested_schema?.properties?.decision?.oneOf;
      // One card authorizes exactly one call. Never synthesize "always approve" or answer arbitrary forms.
      if (entries.length === 1 && id && input.type === "elicitation" && input.mode === "form" &&
          Object.keys(input.requested_schema?.properties ?? {}).length === 1 &&
          ["approve", "deny"].every(value => choices?.some(choice => choice.const === value))) {
        return {pending: {session, requestId: id, state: response.request_state}};
      }
      return {result: "Unsupported approval request. Stop."};
    }
    return {result: "Composio did not confirm the action. Do not retry."};
  }
}
