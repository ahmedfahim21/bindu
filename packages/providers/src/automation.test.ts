/** Test the browser command boundary without a browser, network, or credentials. */
import assert from "node:assert/strict";
import test from "node:test";
import dns from "node:dns/promises";
import { operate, pageText, publicPage, type BrowserAction } from "./automation.js";

test("navigation blocks private addresses, credentials and special protocols", async t => {
  t.mock.method(dns, "lookup", async () => [{address:"8.8.8.8"}, {address:"::ffff:127.0.0.1"}]);
  for (const url of ["file:///etc", "javascript:alert(1)", "data:text/html,x", "http://example.com/",
    "https://user:pass@example.com", "https://127.1", "https://0x7f000001/", "https://[::1]",
    "https://metadata.local", "https://example.com:1234", "https://mixed.example.com/"]) {
    await assert.rejects(publicPage(url), {status:400});
  }
});

test("snapshots omit field values, child text and private labels and have a size limit", () => {
  const page = pageText('- textbox "Email" [ref=e2]: private@site\n  - StaticText "private@site"\n- StaticText "API key: 123"\n- button "Go" [ref=e3]');
  assert.equal(page,'- textbox "Email" [ref=e2]\n- button "Go" [ref=e3]');
  assert.ok(pageText("x".repeat(20_000)).length <= 12000);
});

test("a browser approval is specific to the session, target, page and text", async t => {
  t.mock.method(dns, "lookup", async () => [{address:"8.8.8.8"}]);
  const calls: string[][] = [];
  let name = "City";
  let destination = "/checkout";
  let fieldType = "text";
  const invoke = async (...args: string[]) => {
    if (args[0] === "snapshot") return JSON.stringify({ data:{snapshot:"form",refs:{
      e1:{role:"textbox",name}, e2:{role:"link",name:"Next"}, e3:{role:"button",name:"Pay now"},
    }}});
    if (args[1] === "url") return "https://example.org/";
    if (args[1] === "attr") return args[3] === "href" ? destination : fieldType;
    if (args[1] === "value") return "Mumbai";
    calls.push(args);
    return "";
  };
  const base = {prompt:"Go to https://example.org/", active:()=>true};
  const observation = await operate(invoke,"s",{...base,command:{action:"snapshot"}});
  assert.ok("page" in observation);
  const request = {...base,page:observation.page,command:{action:"fill",ref:"@e1",text:"Mumbai"} as BrowserAction};
  const decision = await operate(invoke,"s",request);
  assert.ok("stamp" in decision);
  assert.match(decision.preview,/example.org[\s\S]*City[\s\S]*Mumbai/);
  const approved = {...request,permit:decision.stamp};
  await assert.rejects(operate(invoke,"other",approved));
  await assert.rejects(operate(invoke,"s",{...approved,active:()=>false}));
  for (const text of ["London", "--cdp", "abc\nxyz"]) {
    await assert.rejects(operate(invoke,"s",{...approved,command:{...request.command,text}}));
  }
  for (const ref of ["body","e3","e1 --json","e1\n"]) {
    await assert.rejects(operate(invoke,"s",{...request,command:{action:"click",ref}}));
  }
  const link = {...request, command:{action:"click" as const,ref:"e2"}};
  const review = await operate(invoke,"s",link);
  assert.ok("stamp" in review);
  destination = "/page/2/";
  await assert.rejects(operate(invoke,"s",{...link,permit:review.stamp}));
  name = "Password";
  await assert.rejects(operate(invoke,"s",approved));
  name = "City";
  fieldType = "password";
  await assert.rejects(operate(invoke,"s",approved), /handoff/);
  fieldType = "text";
  await assert.rejects(operate(invoke,"s",{...base,command:{action:"open",url:"https://example.org/?token=abc"}}), /handoff/);
  const other = await operate(invoke,"s",{...base,command:{action:"open",url:"https://other.org/"}});
  assert.ok("stamp" in other);
  assert.deepEqual(calls,[]);
  await operate(invoke,"s",approved);
  assert.deepEqual(calls,[["fill","@e1","Mumbai"]]);
});

test("routine navigation runs autonomously while consequential or ambiguous controls wait", async t => {
  t.mock.method(dns, "lookup", async () => [{address:"8.8.8.8"}]);
  const actions: string[][] = [];
  const base = {prompt:"Find blue chairs on https://example.org/", active:()=>true};
  async function perform(role: string, name: string, attribute: string, action: BrowserAction["action"] = "click", text?: string) {
    actions.length = 0;
    const invoke = async (...args: string[]) => {
      if (args[0] === "snapshot") return JSON.stringify({data:{snapshot:"items",refs:{e1:{name,role}}}});
      if (args[1] === "url") return "https://example.org/";
      if (args[1] === "attr") return args[3] === "autocomplete" || (args[3] === "href" && role === "button") ? "" : attribute;
      if (args[1] === "value") return text ?? "";
      actions.push(args);
      return "";
    };
    const observation = await operate(invoke,"s",{...base,command:{action:"snapshot"}});
    assert.ok("page" in observation);
    return operate(invoke,"s",{...base,page:observation.page,command:{action,ref:"e1",text}});
  }
  for (const [name, href] of [["Next →","/page/2/"],["2","?page=2"],["Blue chairs","/products/blue-chairs"]]) {
    assert.ok("page" in await perform("link",name,href));
    assert.deepEqual(actions,[["open", new URL(href,"https://example.org/").href]]);
  }
  assert.ok("page" in await perform("button","Show more","button"));
  assert.deepEqual(actions,[["click","@e1"]]);
  assert.ok("page" in await perform("searchbox","Search","search","fill","blue chairs"));
  assert.deepEqual(actions,[["fill","@e1","blue chairs"]]);
  for (const [role, name, attr] of [
    ["button","Show more","submit"], ["button","Load more",""], ["button","Submit","button"],
    ["button","Send","button"], ["button","Continue","button"], ["button","Delete","button"],
    ["link","Next","/destroy/1"], ["link","Next","/checkOut"], ["link","Next","/checkout"], ["link","Next","/products/%64elete"],
    ["link","Next","/page/2/?action=pay"], ["link","Next","https://other.org/page/2/"],
    ["link","Confirm","/docs/guide"], ["link","Add to cart","/products/1"], ["link","Next","/sign_out"],
  ]) {
    assert.ok("stamp" in await perform(role,name,attr),name+" "+attr);
    assert.deepEqual(actions,[]);
  }
  await assert.rejects(perform("button","Place order","button"),/handoff/);
  assert.ok("stamp" in await perform("searchbox","Search","search","fill","private page data"));
  assert.ok("stamp" in await perform("searchbox","Search","search","fill","example"));
  assert.ok("stamp" in await perform("searchbox","Search","submit","fill","blue chairs"));
  assert.ok("stamp" in await perform("searchbox","Search","search","enter"));
  assert.deepEqual(actions,[]);
});
