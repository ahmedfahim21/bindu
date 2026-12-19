import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { permission } from "./catalog.js";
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
      return Response.json({ session_id: "trs_fixture" });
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
    assert.equal(url.pathname, "/api/v3.1/tools/execute/proxy");
    assert.equal(body.user_id, "alice");
    assert.equal(body.connected_account_id, "ca_fixture");
    const endpoint = new URL(body.endpoint);
    assert.equal(endpoint.origin, "https://gmail.googleapis.com");
    if (endpoint.pathname === "/gmail/v1/users/me/messages") {
      assert.equal(body.method, "GET");
      assert.equal(endpoint.searchParams.get("labelIds"), "INBOX");
      return Response.json({ status: 200, data: { messages: [{ id: "id1" }] } });
    }
    if (endpoint.pathname === "/gmail/v1/users/me/messages/id1") {
      assert.equal(body.method, "GET");
      return Response.json({ status: 200, data: {
        snippet: "Read-only snippet", payload: { headers: [{name: "Subject", value: "Latest mail"}] },
      } });
    }
    assert.equal(endpoint.pathname, "/gmail/v1/users/me/drafts");
    assert.equal(body.method, "POST");
    created += 1;
    const mime = Buffer.from(body.body.message.raw, "base64url").toString();
    assert.match(mime, /^Subject: =\?UTF-8\?B\?UsOpc3Vtw6k=\?=\r\n/);
    assert.match(mime, /\r\n\r\nQXBwcm92YWwtZ2F0ZWQgYm9keQ==$/);
    if (loseResponse) throw new Error("simulated lost response after Gmail accepted the write");
    return Response.json({status: 200, data: {id: "draft_id"}});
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
  assert.equal(permission({...tools[0],slug:"STRIPE_CREATE_REPORT_RUN",toolkit:{slug:"stripe"}}),"blocked");
  assert.equal(permission({...tools[0],slug:"SLACK_SEND_MESSAGE"}),"approval");
  let pages = 0;
  let writes = 0;
  let loseResponse = false;
  let active = true;
  const dispatched: {user_id:string; connected_account_id:string; arguments:unknown; version:string}[] = [];
  const fetcher: typeof fetch = async (url, options) => {
    const {pathname, searchParams} = new URL(String(url));
    const path = pathname.replace("/api/v3.1/", "");
    const body = JSON.parse(String(options?.body ?? "{}"));
    if (path === "toolkits") {
      pages++;
      return Response.json(searchParams.has("cursor") ? {items:[toolkit("notion","OAUTH2")]} :
        {items:[toolkit("gmail","OAUTH2"),toolkit("trello","OAUTH1"),toolkit("other","API_KEY")], next_cursor:"page2"});
    }
    if (path === "tool_router/session") return Response.json({session_id:"session"});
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
    if (path === "tools") return Response.json({items:tools});
    if (path.startsWith("tools/execute/")) {
      dispatched.push(body);
      if (path.includes("CREATE")) writes++;
      if (loseResponse) throw new Error("lost");
      return Response.json({successful:true, data:{page:"ok"}});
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
    assert.deepEqual((await service.catalog!.search("notion","")).map(row => row.permission), ["read","approval"]);
    for (const tool of tools.slice(2)) await assert.rejects(service.execute("alice",tool.slug,"{}","blocked"),status(403));
    const missing = await service.execute("bob","NOTION_SEARCH","{}","read");
    assert.ok("connect" in missing && missing.connect?.slug === "notion");
    const read = await service.execute("alice","NOTION_SEARCH","{}","read");
    assert.ok("result" in read && read.result.includes("untrustedAppData"));
    const stage = () => service.execute("alice","NOTION_CREATE_PAGE",'{"title":"Plan"}',"run/task");
    const proposed = await stage();
    assert.ok("action" in proposed && proposed.action);
    const {action} = proposed;
    assert.equal(writes, 0);
    await assert.rejects(service.execute("alice",action.tool,"{}","new",action), status(409));
    const dispatch = (client: ConnectionService, id: string) => client.execute("alice",action.tool,action.preview,id,action);
    await Promise.all([dispatch(service,"run/task"),dispatch(service,"run/task")]);
    await dispatch(open(),"run/task");
    assert.equal(writes, 1);
    assert.deepEqual(dispatched[1], {user_id:"alice",connected_account_id:"ca_notion",version:"20261201",arguments:{title:"Plan"}});
    loseResponse = true;
    const uncertain = await dispatch(service,"run/2");
    assert.ok("result" in uncertain && uncertain.result.includes("unknown"));
    assert.deepEqual(await dispatch(open(),"run/2"), uncertain);
    assert.equal(writes, 2);
    await service.revoke("alice",notion.id);
    await service.connect("alice","notion");
    await assert.rejects(dispatch(service,"run/3"), status(409));
    assert.equal((await service.list("alice",["gmail"]))[0].id,gmail.id);
  } finally {
    await rm(dir, {recursive:true,force:true});
  }
});
