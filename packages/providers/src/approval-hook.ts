/** Optional external authority for managed tools and browser confirmations. */
import type { AppAction } from "@bindu/contracts";
import { key, ProviderError } from "./store.js";

export type RunContext = { botId: string; origin: "conversation" | "background" };
export type Invocation = RunContext & {
  invocationId: string;
  ownerId: string;
  runId: string;
  tool: string;
  connectionId: string;
  toolVersion: string;
  arguments: Record<string, unknown>;
};

export function invocation(ownerId: string, runId: string, task: string, context: RunContext, action: AppAction): Invocation {
  return {
    invocationId: key(JSON.stringify([ownerId, runId, task])), ownerId, runId,
    botId: context.botId, origin: context.origin, tool: action.tool, connectionId: action.connectionId,
    toolVersion: action.version, arguments: JSON.parse(action.preview),
  };
}

type Phase = { phase: "review" | "claim" } | { phase: "complete"; result: "executed" | "failed" | "unknown" };
type Decision = "allow" | "deny" | "pending";

/** The review endpoint may be polled. A claim must grant permission at most once. */
export function approvalHook(env = process.env, send = fetch) {
  const url = env.BINDU_APPROVAL_HOOK_URL;
  const secret = env.BINDU_APPROVAL_HOOK_SECRET;
  if (!url && !secret) return;
  const endpoint = url && URL.parse(url);
  if (!secret?.trim() || !endpoint || endpoint.username || endpoint.password || endpoint.hash ||
    !(endpoint.protocol === "https:" || (endpoint.protocol === "http:" && ["localhost","127.0.0.1","[::1]"].includes(endpoint.hostname)))) {
    throw new Error("Configure an HTTPS approval hook URL and a secret together");
  }
  return async (call: Invocation, phase: Phase): Promise<Decision> => {
    const response = await send(endpoint, {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(8000),
      headers: { "content-type": "application/json", authorization: "Bearer " + secret },
      body: JSON.stringify({...call, ...phase}),
    });
    if (response.status !== 200) {
      await response.body?.cancel();
      throw new ProviderError(503, "Approval service unavailable");
    }
    const data = await response.json() as {decision?: Decision; approvalId?: string};
    if (typeof data?.approvalId !== "string" || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(data.approvalId) ||
        (data.decision !== "allow" && data.decision !== "deny" && data.decision !== "pending")) {
      throw new ProviderError(503, "Invalid approval response");
    }
    return data.decision;
  };
}

/** Never retry a provider write on failure to deliver its receipt. */
export async function reportExecution(hook: NonNullable<ReturnType<typeof approvalHook>>, call: Invocation,
  result: Extract<Phase,{phase:"complete"}>["result"]) {
  try {
    if (await hook(call, {phase:"complete", result}) !== "allow") throw new Error("Receipt rejected");
  } catch (error) {
    console.error("ApprovalReceiptFailed", call.invocationId, error instanceof Error ? error.name : "unknown");
  }
}
