import { defineExtension, defineTool, defineSignal } from "@earendil-works/pi-durable";
import { arr, obj, opt, str } from "@earendil-works/pi-schema";
import { ProviderError, type RunContext, type ConnectionService } from "@bindu/providers";
import type { ManagedApp, UserQuestion } from "@bindu/contracts";

export const userAnswer = defineSignal({
  name: "bindu.answer", version: 1, schema: obj({ choices: arr(str()), custom: opt(str()) }),
});

export const waitingTools = new Set(["ask_user_question", "connect_apps", "app_execute"]);

export function connectionQuestion(apps: ManagedApp[]): Omit<UserQuestion, "id"> {
  return {question: "Connect to continue", apps, options: ["Connected", "Skip"], multiple: false};
}

const text = (value: unknown) => ({output: [{type: "text" as const, text: typeof value === "string" ? value : JSON.stringify(value)}]});
const sleep = () => ({kind: "sleep" as const, signals: [userAnswer.key("reply")]});
const failure = (cause: unknown) => ({...text(cause instanceof ProviderError ? cause.message : "App unavailable or invalid input."), isError: true});

/** Give Pi a bounded discovery surface. Only Bindu can choose credentials and signal a paused tool. */
export function appTools(service: ConnectionService, owner: string, runId: string, cancelled: () => boolean, allowed: () => boolean, context?: RunContext) {
  const catalog = service.catalog!;
  const blocked = () => ({...text("Managed apps are disabled during browser work."), isError: true});
  return defineExtension({name: "bindu-apps", tools: [
    defineTool({
      name: "find_apps", description: "Find managed apps by name, or list all app slugs. Use to resolve unfamiliar names.",
      parameters: obj({search: opt(str())}), replay: "safe",
      async execute({search}) {
        if (!allowed()) return blocked();
        try {
          return text((await catalog.apps()).filter(app => !search || (app.name + " " + app.slug).toLowerCase().includes(search.toLowerCase()))
            .map(app => [app.name, app.slug]));
        } catch (cause) { return failure(cause); }
      },
    }),
    defineTool({
      name: "connect_apps", description: "Connect one or more apps in chat and wait for authorization. Use for explicit requests and missing connections. Include all required apps together.",
      parameters: obj({apps: arr(str(), {minItems: 1, maxItems: 10})}), replay: "safe",
      async execute({apps}, api, ctx) {
        if (!allowed()) return blocked();
        try {
          const answer = await api.readSignal(userAnswer, "reply", ctx);
          if (answer?.kind === "value" && answer.value.choices[0] === "Skip") return text("User declined. Do not retry.");
          const unique = new Map((await Promise.all(apps.map(name => catalog.app(name)))).map(app => [app.slug, app]));
          const rows = await service.list(owner, [...unique.keys()]);
          for (const row of rows) if (row.status === "connected") unique.delete(row.app);
          if (!unique.size) return text({connected: apps});
          if (answer?.kind === "value") return text("Connection expired. Ask to reconnect.");
          await api.details(connectionQuestion([...unique.values()]), ctx);
          return sleep();
        } catch (cause) { return failure(cause); }
      },
    }),
    defineTool({
      name: "app_search", description: "Ask Composio Tool Router how to accomplish a task in a connected app. Describe the intended outcome in search. For a missing input schema, pass the exact tool slug as tool.",
      parameters: obj({app: str(), search: opt(str({maxLength: 1500})), tool: opt(str())}), replay: "safe",
      async execute({app, search, tool}) {
        if (!allowed()) return blocked();
        try {
          const {slug} = await catalog.app(app);
          if (!tool) return text(await service.search(owner, runId, slug, search?.trim() || "Common actions in " + app));
          const action = await catalog.tool(tool);
          if (action.toolkit.slug !== slug) return text("Tool belongs to a different app.");
          return text({name: action.name, description: action.description, parameters: action.input_parameters});
        } catch (cause) { return failure(cause); }
      },
    }),
    defineTool({
      name: "app_execute", description: "Run a discovered app tool. Pass arguments as a JSON object encoded as a string. Missing connections and changes pause for the user. Never retry an uncertain change.",
      parameters: obj({tool: str(), arguments: str({maxLength: 16000})}), replay: "safe",
      async execute({tool, arguments: input}, api, ctx) {
        if (!allowed()) return blocked();
        try {
          const answer = await api.readSignal(userAnswer, "reply", ctx);
          const choice = answer?.kind === "value" ? answer.value.choices[0] : undefined;
          if (choice === "Skip") return text("User declined. Do not retry.");
          if (cancelled()) return text("Cancelled");
          // A connection and an approval must have separate durable question IDs.
          if (choice === "Connected") return text("Connection ready. Call app_execute again with the original action.");
          const decision = choice === "Approve" ? "approve" : choice === "Deny" ? "deny" : undefined;
          const result = await service.execute(owner, tool, input, runId, String(api.taskId), decision, context, cancelled);
          if ("result" in result) return text(result.result);
          if (result.connect) await api.details(connectionQuestion([result.connect]), ctx);
          else await api.details({question: result.title, apps: [result.app], action: result.action, options: ["Approve","Deny"], multiple: false}, ctx);
          return sleep();
        } catch (cause) { return failure(cause); }
      },
    }),
  ]});
}
