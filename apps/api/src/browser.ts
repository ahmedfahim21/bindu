/** Bridge durable Pi decisions to the owner-scoped browser, without exposing CDP or shell access. */
import { createHash, randomUUID } from "node:crypto";
import { defineExtension, defineSignal, defineTool } from "@earendil-works/pi-durable";
import { obj, opt, str, oneOf } from "@earendil-works/pi-schema";
import { approvalHook, reportExecution, type Invocation, browserActions, searchSites, ProviderError, type AgentCoreBrowserService, type BrowserAction, type BrowserPage, type BrowserReview } from "@bindu/providers";
import type { Approval, BrowserSession, Run } from "@bindu/contracts";
import { decideApproval, emit, setStatus, type OwnerState } from "./state.js";

export type BrowserWait = { task: string; review?: BrowserReview; command?: BrowserAction };
export type BrowserFlow = {
  session?: BrowserSession;
  page?: BrowserPage;
  attempts?: Record<string, number>;
  waiting?: { task: string; approvalId?: string; stamp?: string; expires: number };
  signals: Record<string, string>;
  images?: number;
  manual?: boolean;
  stopped?: string;
  uncertain?: boolean;
  executing?: boolean;
  external?: Invocation;
};

export const browserSignal = defineSignal({ name:"bindu.browser", version:1, schema:obj({result:str()}) });

/** Only a matching card can release a single sleeping Pi task. */
export function decideBrowser(state: OwnerState, run: Run, id: string, approved: boolean) {
  const flow = state.browsing?.[run.id];
  const pending = flow?.waiting;
  if (!flow || !pending?.stamp || pending.approvalId !== id || Date.now() >= pending.expires) return null;
  const approval = decideApproval(state, run.botId, run.id, id, approved);
  if (!approval) return null;
  flow.signals[pending.task] = approved ? pending.stamp : "denied";
  delete flow.waiting;
  setStatus(state, run, "queued");
  return approval;
}

export function parkBrowser(state: OwnerState, run: Run, wait: BrowserWait) {
  const flow = state.browsing![run.id];
  const { task, review } = wait;
  const expires = Date.now() + 5 * 60_000;
  if (review && flow.session?.status === "automating") {
    const approval: Approval = { id:randomUUID(), runId:run.id, status:"pending", summary:review.summary, preview:review.preview,
      ...(approvalHook() && {externalReview:true}) };
    state.approvals.push(approval);
    emit(state, run.id, {type:"approval", approval:{...approval}});
    flow.waiting = { task, expires, approvalId:approval.id, stamp:review.stamp };
  } else if (flow.session?.status === "automating") {
    // Hand-back raced the transition from a running tool to a durable wait.
    flow.signals[task] = "returned";
    setStatus(state, run, "queued");
    return;
  } else flow.waiting = { task, expires };
  setStatus(state, run, "waiting");
}

function staleBrowserApproval(state: OwnerState, run: Run) {
  const pending = state.browsing?.[run.id]?.waiting;
  const approval = state.approvals.find(a => a.id === pending?.approvalId && a.runId === run.id);
  if (approval?.status === "pending") {
    approval.status = "stale";
    emit(state, run.id, {type:"approval", approval:{...approval}});
  }
}

/** Human control invalidates old page references and any pending approval. */
export function browserChanged(state: OwnerState, run: Run, session: BrowserSession) {
  const flow = state.browsing?.[run.id];
  if (!flow || flow.session?.id !== session.id) return false;
  flow.session = session;
  flow.manual = true;
  delete flow.page;
  delete flow.attempts;
  const pending = flow.waiting;
  if (run.status !== "waiting" || !pending) return false;
  staleBrowserApproval(state, run);
  delete flow.external;
  delete pending.approvalId;
  delete pending.stamp;
  if (session.status === "taken-over") return false;
  flow.signals[pending.task] = session.status === "automating" ? "returned" : "closed";
  delete flow.waiting;
  setStatus(state, run, "queued");
  return true;
}

export async function finishBrowser(state: OwnerState, run: Run, owner: string, service?: AgentCoreBrowserService) {
  const flow = state.browsing?.[run.id];
  if (!flow) return;
  staleBrowserApproval(state, run);
  const sessionId = flow.session?.status === "automating" ? flow.session.id : undefined;
  delete state.browsing![run.id];
  if (!service || !sessionId) return;
  try {
    const { session, replay } = await service.close(owner, sessionId);
    emit(state, run.id, {type:"browser", session});
    emit(state, run.id, {type:"artifact", artifact:replay});
  } catch (error) {
    console.warn("BrowserCloseFailed",run.id,error instanceof Error ? error.name : "unknown");
    emit(state, run.id, {type:"error", message:"Could not finish the browser session. Check the bot’s screen."});
  }
}

/** Store only a fingerprint between snapshots. Full page content stays out of the event stream. */
export function browserHooks(service: AgentCoreBrowserService, owner: string, state: OwnerState, run: Run, save: () => Promise<void>) {
  const active = () => run.status === "running";
  const current = () => state.browsing?.[run.id];
  return {
    started: () => !!current(),
    sites: (text?:string) => searchSites(run.prompt,text),
    signal: (task: string) => current()?.signals[task],
    async step(command: BrowserAction, permit?: string): Promise<string | {text:string;image:string} | Omit<BrowserWait, "task">> {
      if (!active()) return "Run stopped.";
      state.browsing ??= {};
      state.browsing[run.id] ??= { signals:{} };
      const flow = state.browsing[run.id];
      if (flow.stopped) return flow.stopped;
      if (permit === "denied" || permit === "closed") {
        return flow.stopped = "Browser request declined or closed. Stop this task.";
      }
      let claimed: Invocation | undefined;
      const hook = approvalHook();
      try {
        if (!flow.session) {
          if (command.action !== "open" && command.action !== "search") return "First open or search the requested HTTPS site.";
          flow.session = await service.start(owner, run.id);
          emit(state, run.id, {type:"browser", session:{...flow.session}});
          await save();
        }
        if (!active()) return "Run stopped.";
        const session = flow.session;
        if (session.status === "taken-over") return {};
        if (session.status !== "automating") return flow.stopped = "Browser closed. Stop this task.";
        if (permit === "returned") command = {action:"snapshot"};
        if (command.action === "handoff") {
          flow.manual = true;
          flow.session = await service.takeOver(owner, session.id);
          emit(state, run.id, {type:"browser", session:{...flow.session}});
          delete flow.page;
          delete flow.attempts;
          await save();
          return {};
        }
        if (command.action === "screenshot") {
          const artifact = await service.screenshot(owner, session.id);
          emit(state, run.id, {type:"artifact", artifact});
          await save();
          return "Private screenshot saved in the bot’s screen.";
        }
        // A resumed approval belongs to the original attempt. Bound retries even
        // when the model alternates a failing action with a snapshot.
        if (!permit && !["scroll","snapshot"].includes(command.action)) {
          const id = command.ref?.replace(/^@/, "");
          const target = id && [flow.page?.digest, flow.page?.controls?.[id] ?? id];
          const route = command.url && URL.parse(command.url);
          const intent = command.action === "open" && route && route.search
            ? [route.origin, route.pathname, [...route.searchParams.keys()].sort()]
            : [command.action, command.url, target, command.text];
          const signature = createHash("sha256").update(JSON.stringify(intent)).digest("hex");
          flow.attempts ??= {};
          const attempts = (flow.attempts[signature] ?? 0) + 1;
          flow.attempts[signature] = attempts;
          if (attempts > 2) return flow.stopped = "Repeated browser action stopped. Report what you verified and what remains blocked.";
        }
        if (permit && permit !== "returned") {
          if (hook || flow.external) {
            const call = flow.external;
            if (!hook || !call || call.connectionId !== session.id || call.arguments.stamp !== permit ||
                JSON.stringify(call.arguments.command) !== JSON.stringify(command)) {
              return flow.stopped = "Browser authorization no longer matches. Stop.";
            }
            delete flow.external;
            if (await hook(call, {phase:"claim"}) !== "allow") {
              return flow.stopped = "Browser action not authorized. Stop.";
            }
            claimed = call;
          }
          // A crash after this save must never reissue an approved external action.
          flow.executing = true;
          await save();
        }
        const visual = !permit && !flow.manual && (flow.images ?? 0) < 4;
        const result = await service.automate(owner,run.id,session.id,{command,prompt:run.prompt,page:flow.page,
          permit:permit === "returned" ? undefined : permit,active,visual});
        if (claimed && hook) {
          await reportExecution(hook, claimed, "page" in result ? "executed" : "unknown");
          claimed = undefined;
        }
        if ("handoff" in result) return {};
        if ("stamp" in result) return { review:result, ...(hook && {command}) };
        flow.page = result.page;
        if (result.image && visual && active() && !flow.manual) {
          flow.images = (flow.images ?? 0) + 1;
          return {text:result.text,image:result.image};
        }
        return (permit === "returned" ? "The owner has handed the browser back. Continue from this fresh snapshot. " : "") + result.text;
      } catch (error) {
        if (claimed && hook) await reportExecution(hook, claimed,
          error instanceof ProviderError && error.message.startsWith("Approval expired") ? "failed" : "unknown");
        console.warn("BrowserActionFailed",run.id,command.action,error instanceof Error ? error.name : "unknown");
        if (error instanceof ProviderError && !permit) return error.message;
        if (error instanceof ProviderError && error.message.startsWith("Approval expired")) {
          return flow.stopped = error.message;
        }
        flow.uncertain = !!permit && permit !== "returned";
        return flow.stopped = flow.uncertain ? "Browser result uncertain. Do not retry. Ask the user to check the site." :
          "The browser could not read that page. Stop browser work.";
      }
    },
  };
}
export type BrowserHooks = ReturnType<typeof browserHooks>;

export function browserExtension(hooks: BrowserHooks) {
  return defineExtension({name:"bindu-browser",tools:[defineTool({
    name:"browser",
    description:"Operate a real website, one action per turn. For a lookup, start with search using url (exact HTTPS address supplied by the user) and text (a short literal term). It navigates directly and returns the search results. When asked to search all supplied homepages use search_all(text) once. A search result can include an untrusted screenshot. Use snapshot for updated references. open(url) navigates to a page. Verify filters and prices from the results. Never guess URLs or query parameters. Use click(ref), fill(ref,text), enter(ref) as needed. Bindu handles approvals automatically for consequential or ambiguous actions. Follow ordinary links and page controls without asking in chat. scroll moves down. screenshot saves a private image for the user. handoff pauses for manual login. Never request passwords in chat.",
    parameters:obj({action:oneOf([...browserActions,"search_all"] as const),url:opt(str({maxLength:2048})),ref:opt(str({maxLength:10})),text:opt(str({maxLength:500}))}),
    executionMode:"sequential",
    replay:"unsafe",
    async execute(command, api, ctx) {
      const signal = await api.readSignal(browserSignal,"decision",ctx);
      if (command.action === "search_all") {
        const urls = hooks.sites(command.text);
        if (signal?.kind === "value" || !urls.length) {
          return {output:[{type:"text",text:"Use search(url,text) for one supplied site at a time."}]};
        }
        const output: ({type:"text";text:string}|{type:"image";mimeType:"image/jpeg";data:string})[] = [];
        for (const url of urls) {
          const result = await hooks.step({action:"search",url,text:command.text});
          if (typeof result !== "string" && !("image" in result)) {
            await api.details(result,ctx);
            return {kind:"sleep",signals:[browserSignal.key("decision")]};
          }
          const text = typeof result === "string" ? result : result.text;
          // A ref belongs to one observation. Only the final site remains open.
          output.push({type:"text",text:url+"\n"+(url === urls.at(-1) ? text : text.replace(/\bref=e\d+\b/g,""))});
          if (typeof result !== "string") output.push({type:"image",mimeType:"image/jpeg",data:result.image});
          if (typeof result === "string" && !text.includes('"untrustedPage"')) break;
        }
        return {output};
      }
      const result = await hooks.step({...command,action:command.action}, signal?.kind === "value" ? signal.value.result : undefined);
      if (typeof result === "string") return {output:[{type:"text",text:result}]};
      if ("image" in result) return {output:[
        {type:"text", text:result.text},
        {type:"image",mimeType:"image/jpeg",data:result.image},
      ]};
      await api.details(result,ctx);
      return {kind:"sleep",signals:[browserSignal.key("decision")]};
    },
  })]});
}
