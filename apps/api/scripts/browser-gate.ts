/** Paid, opt-in Sarvam and AgentCore evaluation against public demo pages and isolated actors. */
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { createClient } from "rivetkit/client";
import { createProviderRouter, FixtureStore } from "@bindu/providers";
import { cleanupBrowserSmoke } from "../../../packages/providers/src/browser-smoke-cleanup.js";
import { registry } from "../src/actor.js";
import { createHandler } from "../src/http.js";
import { terminal } from "../src/state.js";
import type { Bot, Run } from "@bindu/contracts";

assert.ok(process.env.BINDU_BROWSER_EVAL === "1" && process.env.SARVAM_API_KEY && process.env.AWS_REGION &&
  process.env.BINDU_AGENTCORE_BROWSER_IDENTIFIER && process.env.BINDU_ARTIFACTS_BUCKET);
const storage = await mkdtemp(join(tmpdir(),"bindu-browser-eval-"));
Object.assign(process.env,{RIVETKIT_STORAGE_PATH:storage, BINDU_PROVIDER_DATA_DIR:storage,
  BINDU_AUTH_MODE:"fixture", BINDU_MODEL_PROVIDER:"sarvam", BINDU_BROWSER_PROVIDER:"agentcore", BINDU_TOOL_PROVIDER:"fixture"});
delete process.env.RIVET_ENDPOINT;
delete process.env.RIVET_TOKEN;
registry.config.enginePort = 16449;
registry.config.startServices = false;
await registry.startAndWait();
const config = registry.parseConfig();
const client = createClient<typeof registry>({endpoint:config.endpoint, token:config.token, namespace:config.namespace});
const providers = createProviderRouter();
const handler = createHandler(client, providers);
const user = "fixture-alice";
const actor = client.owner.getOrCreate([user]);
function post(path: string, body: object, identity = user) {
  return handler(new Request("http://localhost/api/bindu/"+path,{method:"POST",
    headers:{Authorization:"Bearer "+identity,"Content-Type":"application/json"},body:JSON.stringify(body)}));
}
const cases = [
  {name:"read",prompt:"Visit https://books.toscrape.com/ in your browser. What is the first book listed and its price? Save a screenshot for me.", expected:/light in the attic/i},
  {name:"click",prompt:"Open https://quotes.toscrape.com/ in your browser. Click Next once to go to page 2. What is the first quote there?", expected:/this life is what you make it/i,
    approval:/^https:\/\/quotes\.toscrape\.com\nlink “Next[^”]*”\nDestination: https:\/\/quotes\.toscrape\.com\/page\/2\/\n/},
  {name:"fill",prompt:"Open https://www.selenium.dev/selenium/web/web-form.html in your browser. Fill the Text input with Mumbai. Do not submit. Tell me when filled.",expected:/Mumbai|filled/i,
    approval:/^https:\/\/www\.selenium\.dev\ntextbox “Text input”\nText: Mumbai\n/},
  {name:"deny",prompt:"Visit https://www.selenium.dev/selenium/web/web-form.html and fill Text input with Mumbai. If I decline permission, stop and say declined.",expected:/declined|denied/i,
    approval:/^https:\/\/www\.selenium\.dev\ntextbox “Text input”\nText: Mumbai\n/},
  {name:"handoff",prompt:"Open https://books.toscrape.com/ then hand the browser to me using handoff. After I return control, report the first listed book.",expected:/light in the attic/i},
];
try {
  const selected = cases.filter(t=>!process.argv[2] || t.name===process.argv[2]);
  assert.ok(selected.length, "Unknown evaluation case");
  for (const task of selected) {
    const started = Date.now();
    const bot: Bot = await (await post("bots",{name:"Browser "+task.name})).json();
    const path = "bots/"+bot.id+"/runs";
    const run: Run = await (await post(path,{prompt:task.prompt})).json();
    let decided = false, returned = false;
    console.log("Starting",task.name);
    try {
      for (;;) {
        await wait(500);
        const record = await actor.events(bot.id,run.id,0);
        assert.ok(record && Date.now()-started < 210_000);
        const {events,run:current} = record;
        const browser = events.filter(e=>e.type==="browser").at(-1);
        if (terminal(current.status)) {
          const answer = events.map(e=>e.type==="text" ? e.text : e.type==="error" ? e.message : "").join("");
          console.log(task.name,current.status,Math.round((Date.now()-started)/1000),"seconds");
          console.log("Events",events.filter(e=>e.type!=="text").map(e=>e.type==="error" ? e.message : e.type).join(" "));
          assert.ok(current.status === "completed" && browser && task.expected.test(answer));
          assert.ok(!events.some(e=>e.type==="error"));
          assert.ok(events.some(e=>e.type==="artifact" && e.artifact.kind==="replay"));
          if (task.name==="read") assert.ok(/51\.77/.test(answer) && events.some(e=>e.type==="artifact" && e.artifact.kind==="screenshot"));
          if (task.approval) {
            assert.ok(decided);
            assert.ok(events.some(e=>e.type==="approval" && e.approval.status === (task.name==="deny" ? "denied":"approved")));
          }
          if (task.name==="handoff") assert.ok(returned);
          break;
        }
        if (current.status !== "waiting") continue;
        if (browser?.type==="browser" && browser.session.status==="taken-over" && !returned && task.name==="handoff") {
          assert.equal((await post("browser/"+browser.session.id+"/screenshot",{})).status,409);
          assert.ok((await post("browser/"+browser.session.id+"/hand-back",{})).ok);
          returned = true;
          continue;
        }
        const card = events.filter(e=>e.type==="approval").at(-1);
        console.log("Waiting",card?.type==="approval" ? card.approval.summary : "no approval");
        assert.ok(card?.type==="approval" && !decided && task.approval?.test(card.approval.preview ?? ""));
        const decision = path+"/"+run.id+"/approvals/"+card.approval.id;
        assert.equal((await post(decision,{approved:true},"fixture-bob")).status,404);
        assert.ok((await post(decision,{approved:task.name !== "deny"})).ok);
        assert.equal((await post(decision,{approved:true})).status,404);
        decided = true;
      }
    } catch (error) {
      console.error(task.name,"failed",error instanceof Error ? error.message : "unknown");
      process.exitCode = 1;
      await post(path+"/"+run.id+"/cancel",{});
    }
  }
} finally {
  await client.dispose();
  await registry.shutdown();
  await providers.close();
  await cleanupBrowserSmoke(new FixtureStore(storage),user);
  await rm(storage,{recursive:true,force:true});
}
process.exit(process.exitCode ?? 0);
