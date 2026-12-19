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
  let destination = "/next";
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
  destination = "/purchase";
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
