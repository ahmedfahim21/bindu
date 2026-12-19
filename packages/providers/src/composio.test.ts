import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { approvalHook } from "./approval-hook.js";
import { allowedTool, extraApproval } from "./catalog.js";
import { ComposioClient } from "./composio.js";
import { ConnectionService } from "./connections.js";
import { FixtureStore, ProviderError } from "./store.js";

const status = (code: number) => (error: unknown) => error instanceof ProviderError && error.status === code;

test("owner-bound Gmail connection, explicit approvals and ambiguous draft deduplication", async () => {
  const dir = await mkdtemp(join(tmpdir(), "bindu-gmail-"));
  let accountStatus = "INITIATED";
  let loseResponse = false;
  let owned = true;
  let created = 0;
  const accountsPath = "/api/v3.1/connected_accounts";
  const write = { operationId: "run-1", subject: "Résumé", body: "Approval-gated body" };
  const fetcher: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    assert.equal(url.origin, "https://backend.composio.dev");
    assert.equal(new Headers(init?.headers).get("x-api-key"), "fake-project-key");
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    if (url.pathname === "/api/v3.1/tool_router/session") {
      assert.equal(body.user_id, "alice");
      assert.deepEqual(body.toolkits, { enable: ["gmail"] });
      if (!body.connected_accounts) return Response.json({ session_id: "trs_fixture" });
      assert.deepEqual(body.connected_accounts,{gmail:["ca_fixture"]});
      return Response.json({session_id:"trs_pinned",config:{
        user_id:"alice",toolkits:{enabled:["gmail"]},connected_accounts:body.connected_accounts,tools:body.tools,
        tags:{enabled:body.tags.enable,disabled:body.tags.disable,require_approval:body.tags.require_approval},
      }});
    }
    if (url.pathname === "/api/v3.1/tool_router/session/trs_fixture/link") {
      assert.deepEqual(body, { toolkit: "gmail" });
      return Response.json({
        connected_account_id: "ca_fixture",
        redirect_url: "https://app.composio.dev/link/lt_fixture",
      });
    }
    if (url.pathname === accountsPath) {
      assert.deepEqual(Object.fromEntries(url.searchParams), {
        user_ids: "alice", connected_account_ids: "ca_fixture", toolkit_slugs: "gmail", account_type: "PRIVATE",
      });
      return Response.json({ items: owned ? [{
        id: "ca_fixture", status: accountStatus, toolkit: { slug: "gmail" },
        is_disabled: false, auth_config: { is_disabled: false },
      }] : [] });
    }
    assert.equal(url.pathname, "/api/v3.1/tool_router/session/trs_pinned/execute");
    if (body.tool_slug === "GMAIL_FETCH_EMAILS") {
      assert.deepEqual(body.arguments,{label_ids:["INBOX"],max_results:5,include_payload:false});
      return Response.json({result_type:"completed",data:{messages:[
        {subject:"Latest mail",preview:{body:"Read-only snippet"}},
      ]}});
    }
    assert.equal(body.tool_slug,"GMAIL_CREATE_EMAIL_DRAFT");
    assert.deepEqual(body.arguments,{subject:write.subject,body:write.body,is_html:false});
    if (!body.input_responses) return Response.json({result_type:"input_required",input_requests:{draft:{
      type:"elicitation",mode:"form",requested_schema:{properties:{decision:{oneOf:[{const:"approve"},{const:"deny"}]}}},
    }}});
    const decision = body.input_responses.draft.content.decision;
    if (decision === "deny") return Response.json({result_type:"failed"});
    assert.equal(decision,"approve");
    created++;
    if (loseResponse) throw new Error("simulated lost response after Gmail accepted the write");
    return Response.json({result_type:"completed",data:{id:"draft_id"}});
  };
  const service = () => new ConnectionService(new FixtureStore(dir), new ComposioClient("fake-project-key", fetcher));
  try {
    const first = service();
    const connection = await first.connect("alice");
    assert.equal(connection.status, "pending");
    assert.ok(connection.connectLink);
    assert.equal((await first.connect("alice")).id, connection.id);
    await assert.rejects(first.read("alice", connection.id), status(409));
    await assert.rejects(first.read("bob", connection.id), status(404));
    assert.deepEqual(await first.list("bob"), []);
    accountStatus = "ACTIVE";

    const second = service();
    assert.deepEqual(await second.list("alice"), [{id: connection.id, app: "gmail", status: "connected"}]);
    assert.deepEqual((await second.read("alice", connection.id)).messages, [{ subject: "Latest mail", body: "Read-only snippet" }]);
    const denied = await second.requestDraft("alice", connection.id, write);
    assert.equal((await second.respondApproval("alice", denied.id, "deny")).status, "denied");
    assert.equal(created, 0);
    const approved = await second.requestDraft("alice", connection.id, {...write, operationId: "run-2"}, "run-2");
    await assert.rejects(second.respondApproval("bob", approved.id, "approve", "run-2"), status(404));
    await assert.rejects(second.respondApproval("alice", approved.id, "approve"), status(404));
    const results = await Promise.all([
      second.respondApproval("alice", approved.id, "approve", "run-2"),
      second.respondApproval("alice", approved.id, "approve", "run-2"),
    ]);
    assert.deepEqual(results.map(item => item.status), ["approved", "approved"]);
    assert.equal(created, 1);

    loseResponse = true;
    const uncertain = await second.requestDraft("alice", connection.id, {...write, operationId: "run-3"}, "run-3");
    assert.equal((await second.respondApproval("alice", uncertain.id, "approve", "run-3")).status, "uncertain");
    assert.equal((await service().respondApproval("alice", uncertain.id, "approve", "run-3")).status, "uncertain");
    assert.equal(created, 2);

    const stale = await second.requestDraft("alice", connection.id, {...write, operationId: "run-4"}, "run-4");
    owned = false; // Composio no longer returns the stored ID under this owner.
    assert.equal((await second.respondApproval("alice", stale.id, "approve", "run-4")).status, "stale");
    assert.equal((await second.list("alice"))[0].status, "revoked");
    assert.equal(created, 2);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("managed directory, separate private accounts, action policy and durable receipts", async () => {
  const dir = await mkdtemp(join(tmpdir(), "bindu-managed-"));
  const toolkit = (slug: string, scheme: string) => ({
    slug, name: slug, composio_managed_auth_schemes: [scheme],
    meta: {description: slug, categories:[{name:"productivity"}], tools_count:4},
  });
  const tools = [
    ["NOTION_SEARCH", "readOnlyHint"], ["NOTION_CREATE_PAGE", "createHint"],
    ["NOTION_DELETE", "destructiveHint"], ["NOTION_UNKNOWN", "openWorldHint"],
    ["NOTION_EXECUTE_SQL", "readOnlyHint"], ["NOTION_CUSTOM_API_REQUEST", "updateHint"],
  ].map(([slug,tag]) => ({slug, name:slug, version:"20261201", tags:[tag], toolkit:{slug:"notion"}}));
  assert.equal(allowedTool("stripe","STRIPE_CREATE_REPORT_RUN"),false);
  assert.equal(extraApproval({...tools[0],slug:"SLACK_SEND_MESSAGE",description:"Send message",input_parameters:{}}),true);
  let sessions = 0;
  let ignorePolicy = false;
  let malformed = false;
  let pages = 0;
  let writes = 0;
  let loseResponse = false;
  let active = true;
  const dispatched: {path:string; decision?:string}[] = [];
  const fetcher: typeof fetch = async (url, options) => {
    const {pathname, searchParams} = new URL(String(url));
    const path = pathname.replace("/api/v3.1/", "");
    const body = JSON.parse(String(options?.body ?? "{}"));
    if (path === "toolkits") {
      pages++;
      return Response.json(searchParams.has("cursor") ? {items:[toolkit("notion","OAUTH2")]} :
        {items:[toolkit("gmail","OAUTH2"),toolkit("trello","OAUTH1"),toolkit("other","API_KEY")], next_cursor:"page2"});
    }
    if (path === "tool_router/session") {
      if (!body.connected_accounts) return Response.json({session_id:"session"});
      assert.equal(body.user_id,"alice");
      assert.deepEqual(body.connected_accounts,{notion:["ca_notion"]});
      assert.deepEqual(body.toolkits.enable,["notion"]);
      assert.equal(body.workbench.enable,false);
      assert.equal(body.execute.enable_multi_execute,false);
      assert.equal(body.manage_connections.enable,false);
      assert.deepEqual(body.tags.require_approval,["createHint","updateHint"]);
      assert.deepEqual(body.tags.disable,["destructiveHint"]);
      assert.deepEqual(body.tags.enable,["readOnlyHint","createHint","updateHint"]);
      return Response.json({session_id:"private-session-"+(++sessions),config:{
        user_id:body.user_id,connected_accounts:body.connected_accounts,toolkits:{enabled:["notion"]},
        tags:{enabled:body.tags.enable,disabled:body.tags.disable,require_approval:ignorePolicy ? [] : body.tags.require_approval},
      }});
    }
    if (path === "tool_router/session/session/link") return Response.json({
      connected_account_id:"ca_" + body.toolkit, redirect_url:"https://connect.composio.dev/fixture",
    });
    if (path === "connected_accounts") {
      const filter = searchParams.get("toolkit_slugs");
      const slugs = filter ? [filter] : ["gmail","notion"];
      return Response.json({items:searchParams.get("user_ids") === "alice" ? slugs.map(slug => ({
        id:"ca_" + slug, toolkit:{slug}, status:active ? "ACTIVE" : "INITIATED",
        is_disabled:false, auth_config:{is_disabled:false},
      })) : []});
    }
    if (path.endsWith("/revoke")) return Response.json({});
    if (path.endsWith("/search")) {
      assert.deepEqual(body.queries,[{use_case:"Create a project page"}]);
      return Response.json({success:true,toolkit_connection_statuses:[{current_user_info:"private"}],
        results:[{primary_tool_slugs:["NOTION_CREATE_PAGE","NOTION_DELETE"],recommended_plan_steps:["Choose a parent"]}],
        tool_schemas:{NOTION_CREATE_PAGE:{toolkit:"NOTION",description:"Create page",input_schema:{type:"object"}},
          NOTION_DELETE:{toolkit:"NOTION",description:"Blocked"}}});
    }
    if (path.startsWith("tool_router/session/private-session-") && path.endsWith("/execute")) {
      const decision = body.input_responses?.elicit?.content.decision;
      dispatched.push({path,decision});
      if (body.tool_slug === "NOTION_SEARCH") return Response.json({result_type:"completed",data:{page:"ok"}});
      if (body.tool_slug === "NOTION_UNKNOWN") return Response.json({result_type:"blocked"});
      assert.deepEqual(body.arguments,{title:"Plan"});
      if (!decision) return Response.json({result_type:"input_required",request_state:"private-state",
        input_requests:{elicit:{type:"elicitation",mode:"form",requested_schema:{properties:{
          decision:{oneOf:(malformed ? ["always_approve"] : ["approve","always_approve","deny"]).map(value=>({const:value}))},
        }}}}});
      assert.equal(body.request_state,"private-state");
      assert.equal(body.input_responses.elicit.action,"accept");
      if (decision === "deny") return Response.json({result_type:"failed",error:"User denied"});
      assert.equal(decision,"approve");
      writes++;
      if (loseResponse) throw new Error("lost");
      return Response.json({result_type:"completed",data:{page:"ok"}});
    }
    return Response.json(tools.find(tool => path === "tools/" + tool.slug));
  };
  const open = () => new ConnectionService(new FixtureStore(dir), new ComposioClient("fixture", fetcher));
  try {
    const service = open();
    const [apps] = await Promise.all([service.apps(), service.apps()]);
    assert.deepEqual(apps.map(app => app.slug), ["gmail","trello","notion"]);
    assert.equal(pages, 2);
    await assert.rejects(service.connect("alice","other"), status(400));
    const [gmail,notion] = await Promise.all(["gmail","notion"].map(slug => service.connect("alice",slug)));
    active = false;
    assert.equal((await service.list("alice")).filter(row => row.status === "pending").length, 2);
    active = true;
    assert.equal((await open().list("alice")).filter(row => row.status === "connected" && !row.connectLink).length, 2);
    assert.deepEqual(await service.list("bob"), []);
    await assert.rejects(service.revoke("bob",notion.id), status(404));
    await assert.rejects(service.search("bob","run","notion","Create a project page"),status(409));
    const plan = await service.search("alice","run","notion","Create a project page");
    assert.deepEqual(plan,{tools:[{tool:"NOTION_CREATE_PAGE",description:"Create page",parameters:{type:"object"}}],steps:["Choose a parent"]});
    for (const i of [2,4,5]) await assert.rejects(service.execute("alice",tools[i].slug,"{}","run","blocked"),status(403));
    const missing = await service.execute("bob","NOTION_SEARCH","{}","run","read");
    assert.ok("connect" in missing && missing.connect?.slug === "notion");
    const read = await service.execute("alice","NOTION_SEARCH","{}","run","read");
    assert.ok("result" in read && read.result.includes("untrustedAppData"));
    assert.equal(sessions,1);
    const stage = (task: string) => service.execute("alice","NOTION_CREATE_PAGE",'{"title":"Plan"}',"run",task);
    const proposed = await stage("task");
    assert.ok("action" in proposed && proposed.action);
    assert.doesNotMatch(JSON.stringify(proposed),/private-state|private-session|elicit/);
    assert.deepEqual(await stage("task"),proposed);
    const {action} = proposed;
    assert.equal(writes, 0);
    assert.equal(dispatched.length,2);
    await assert.rejects(service.execute("alice",action.tool,"{}","run","task","approve"), status(409));
    await assert.rejects(service.execute("bob",action.tool,action.preview,"run","task","approve"), status(409));
    const dispatch = (client: ConnectionService, task: string) => client.execute("alice",action.tool,action.preview,"run",task,"approve");
    await assert.rejects(dispatch(service,"missing"),status(409));
    tools[1].version = "changed";
    await assert.rejects(dispatch(service,"task"),status(409));
    tools[1].version = action.version;
    const restarted = open();
    await Promise.all([dispatch(restarted,"task"),dispatch(restarted,"task")]);
    await dispatch(open(),"task");
    assert.equal(writes, 1);
    assert.deepEqual(dispatched[2],{path:dispatched[1].path,decision:"approve"});
    await stage("denied");
    const denied = await open().execute("alice",action.tool,action.preview,"run","denied","deny");
    assert.equal(dispatched.at(-1)?.decision,"deny");
    assert.deepEqual(await dispatch(open(),"denied"),denied);
    assert.equal(writes,1);
    await stage("lost");
    loseResponse = true;
    const uncertain = await dispatch(service,"lost");
    assert.ok("result" in uncertain && uncertain.result.includes("unknown"));
    assert.deepEqual(await dispatch(open(),"lost"), uncertain);
    assert.equal(writes, 2);
    // The external policy must run before either form of Composio /execute.
    loseResponse = false;
    const sent: unknown[] = [];
    let authorize = false;
    const hook = approvalHook({BINDU_APPROVAL_HOOK_URL:"https://hook.example/review",BINDU_APPROVAL_HOOK_SECRET:"fixture"},
      async (url,init) => {
        assert.equal(String(url),"https://hook.example/review");
        assert.equal(init?.redirect,"error");
        assert.equal(init?.method,"POST");
        assert.deepEqual(init?.headers,{"content-type":"application/json",authorization:"Bearer fixture"});
        sent.push(JSON.parse(String(init?.body)));
        return Response.json({decision:authorize ? "allow" : "deny",approvalId:"12345678-1234-1234-1234-123456789abc"});
      });
    const external = () => new ConnectionService(new FixtureStore(dir),new ComposioClient("fixture",fetcher),hook);
    const context = {botId:"bot",origin:"background"} as const;
    const invoke = (task:string,decision?:"approve"|"deny",args=action.preview) =>
      external().execute("alice",action.tool,args,"run",task,decision,context);
    const before = dispatched.length;
    await assert.rejects(external().requestDraft("alice",gmail.id,{operationId:"draft",subject:"Hi",body:"Hello"}),status(403));
    await assert.rejects(external().respondApproval("alice","draft","approve"),status(403));
    // Even a provider-tagged read must not reach /execute without a claim.
    assert.ok("action" in await external().execute("alice","NOTION_SEARCH","{}","run","review-read",undefined,context));
    assert.ok("action" in await invoke("external"));
    await assert.rejects(external().execute("alice",action.tool,action.preview,"run","external","approve",
      {...context,botId:"someoneElse"}),status(409));
    await assert.rejects(invoke("external","approve","{}"),status(409));
    await assert.rejects(dispatch(open(),"external"),status(409));
    assert.deepEqual(sent,[]);
    const refused = await invoke("external","approve");
    assert.deepEqual(refused,{result:"Action was not authorized. Do not retry."});
    authorize = true;
    assert.deepEqual(await invoke("external","approve"),refused);
    assert.ok("action" in await invoke("accepted"));
    assert.equal(dispatched.length,before);
    const done = await invoke("accepted","approve");
    assert.deepEqual(done,{result:'{"untrustedAppData":{"page":"ok"}}'});
    assert.deepEqual(await invoke("accepted","approve"),done);
    assert.equal(dispatched.length,before + 2);
    assert.equal(writes,3);
    const proposal = {ownerId:"alice",runId:"run",...context,tool:action.tool,connectionId:notion.id,
      toolVersion:action.version,arguments:{title:"Plan"}};
    const {key} = await import("./store.js");
    const first = key(JSON.stringify(["alice","run","external"]));
    const second = key(JSON.stringify(["alice","run","accepted"]));
    assert.deepEqual(sent,[
      {...proposal,invocationId:first,phase:"claim"},
      {...proposal,invocationId:second,phase:"claim"},
      {...proposal,invocationId:second,phase:"complete",result:"executed"},
    ]);
    await stage("stale");
    await service.revoke("alice",notion.id);
    await service.connect("alice","notion");
    await assert.rejects(dispatch(service,"stale"), status(409));
    malformed = true;
    assert.ok("result" in await stage("form"));
    assert.ok("result" in await service.execute("alice","NOTION_UNKNOWN","{}","run","blocked"));
    ignorePolicy = true;
    await assert.rejects(service.execute("alice",action.tool,action.preview,"new-run","unsafe"),status(503));
    assert.equal(writes,3);
    assert.equal((await service.list("alice",["gmail"]))[0].id,gmail.id);
  } finally {
    await rm(dir, {recursive:true,force:true});
  }
});

/** Exercise real elicitation on a public read without needing a personal OAuth account or sending a write. */
test("live Tool Router search, denial and one-time approval", {skip: process.env.BINDU_SMOKE_COMPOSIO !== "1"}, async () => {
  const key = process.env.COMPOSIO_API_KEY;
  if (!key) throw new Error("Set COMPOSIO_API_KEY for the live router test");
  const endpoint = "https://backend.composio.dev/api/v3.1/tool_router/session";
  const headers = {"x-api-key":key, "content-type":"application/json"};
  const created = await fetch(endpoint, {method:"POST", headers, redirect:"error", body:JSON.stringify({
    user_id:"bindu-smoke-" + crypto.randomUUID(), toolkits:{enable:["hackernews"]},
    tags:{require_approval:["readOnlyHint"]}, instant:false, workbench:{enable:false}, manage_connections:{enable:false},
  })});
  assert.ok(created.ok);
  const {session_id: session} = await created.json() as {session_id:string};
  assert.ok(session);
  const {router} = new ComposioClient(key);
  try {
    const plan = await router.search(session,"hackernews","Get best Hacker News stories");
    const slug = "HACKERNEWS_GET_BEST_STORIES";
    assert.ok(plan.tools.some(tool => tool.tool === slug));
    for (const decision of ["deny","approve"] as const) {
      const {pending} = await router.execute(session,slug,{});
      assert.ok(pending);
      const answer = await router.execute(session,slug,{}, {pending,decision});
      if (decision === "approve") assert.ok(answer.data);
      else assert.match(answer.result ?? "", /declined/);
    }
  } finally {
    const deleted = await fetch(endpoint + "/" + encodeURIComponent(session), {method:"DELETE",headers,redirect:"error"});
    assert.ok(deleted.ok);
  }
});

test("external approval rejects partial configuration, insecure hosts and invalid responses", async () => {
  const settings = {BINDU_APPROVAL_HOOK_URL:"https://example.invalid/hook",BINDU_APPROVAL_HOOK_SECRET:"fixture"};
  assert.equal(approvalHook({}),undefined);
  assert.throws(()=>approvalHook({BINDU_APPROVAL_HOOK_URL:settings.BINDU_APPROVAL_HOOK_URL}));
  assert.throws(()=>approvalHook({...settings,BINDU_APPROVAL_HOOK_URL:"http://example.org"}));
  const call = {ownerId:"o",runId:"r",botId:"b",invocationId:"t",origin:"conversation" as const,tool:"READ",
    connectionId:"c",toolVersion:"1",arguments:{}};
  for (const response of [new Response(null,{status:503}),Response.json({decision:"allow"}),
      Response.json({decision:"yes",approvalId:"12345678-1234-1234-1234-123456789abc"})]) {
    const hook = approvalHook(settings, async()=>response)!;
    await assert.rejects(hook(call,{phase:"claim"}),status(503));
  }
});
