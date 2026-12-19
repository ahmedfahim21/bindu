import { defineExtension, defineTool, defineSignal } from "@earendil-works/pi-durable";
import { arr, obj, opt, str } from "@earendil-works/pi-schema";
import { ProviderError, type ConnectionService } from "@bindu/providers";
import type { AppAction, ManagedApp, UserQuestion } from "@bindu/contracts";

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
export function appTools(service: ConnectionService, owner: string, runId: string, approvals: Map<string, AppAction>, cancelled: () => boolean) {
  const catalog = service.catalog!;
  return defineExtension({name: "bindu-apps", tools: [
    defineTool({
      name: "find_apps", description: "Find managed apps by name, or list all app slugs. Use to resolve unfamiliar names.",
      parameters: obj({search: opt(str())}), replay: "safe",
      async execute({search}) {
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
      name: "app_search", description: "Find available actions in one managed app. Use a short keyword or omit search for common actions. For an exact tool slug pass tool to load its input schema.",
      parameters: obj({app: str(), search: opt(str()), tool: opt(str())}), replay: "safe",
      async execute({app, search, tool}) {
        try {
          const {slug} = await catalog.app(app);
          if (!tool) return text(await catalog.search(slug, search ?? ""));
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
        try {
          const answer = await api.readSignal(userAnswer, "reply", ctx);
          const choice = answer?.kind === "value" ? answer.value.choices[0] : undefined;
          if (choice === "Skip" || choice === "Deny") return text("User declined. Do not retry.");
          if (cancelled()) return text("Cancelled");
          const id = String(api.taskId);
          const approved = choice === "Approve" ? approvals.get(id) : undefined;
          if (choice === "Approve" && !approved) return text("Approval unavailable. Stop.");
          const result = await service.execute(owner, tool, input, runId + "/" + id, approved);
          if ("result" in result) return text(result.result);
          if (choice) return text("Connection ready. Call app_execute again to request approval for this change.");
          if (result.connect) await api.details(connectionQuestion([result.connect]), ctx);
          else await api.details({question: result.title, apps: [result.app], action: result.action, options: ["Approve","Deny"], multiple: false}, ctx);
          return sleep();
        } catch (cause) { return failure(cause); }
      },
    }),
  ]});
}
