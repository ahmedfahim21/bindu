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

test("store searches use only requested terms, filters and origins, with no arbitrary parameters", async t => {
  t.mock.method(dns, "lookup", async () => [{address:"8.8.8.8"}]);
  const calls: string[][] = [];
  const url = "https://www.flipkart.com/";
  const prompt = "Find green shirts on " + url + " by Acme with 3 stars or higher";
  const invoke = async (...args: string[]) => {
    if (args[1] === "url") return url;
    if (args[0] === "snapshot") return JSON.stringify({data:{snapshot:"results"}});
    calls.push(args);
    return "";
  };
  const run = (command: BrowserAction, request = prompt) => operate(invoke, "s", {command,prompt:request,active:()=>true});
  const command = {action:"search",url,text:"green shirts",brand:"Acme",minStars:"3"} as const;
  const canonical = url + "search?q=green+shirts&p%5B%5D=facets.brand%5B%5D%3DAcme&p%5B%5D=facets.rating%5B%5D%3D3%E2%98%85+%26+above";
  assert.ok("page" in await run(command));
  assert.ok("page" in await run({action:"open",url:canonical}));
  assert.deepEqual(calls,[["open",canonical],["open",canonical]]);
  calls.length = 0;
  for (const unsafe of [
    canonical + "&redirect=checkout", canonical + "&q=other", canonical + "#delete",
    canonical.replace("green+shirts","private"), canonical.replace("Acme","Other"),
    canonical.replace("3%E2","4%E2"), canonical.replace("www.flipkart.com","www.flipkart.com.other.org"),
    canonical.replace("brand","cart"), canonical.replace("green+shirts","green%26order"),
  ]) assert.ok("stamp" in await run({action:"open",url:unsafe}));
  for (const fields of [{brand:"Ac"}, {text:"shirts&buy=1"}, {minStars:"4"}, {url:"https://www.amazon.in/"}]) {
    await assert.rejects(run({...command,...fields}));
  }
  await assert.rejects(run(command,prompt+" and my password"));
  assert.deepEqual(calls,[]);
  const amazon = "https://www.amazon.in/";
  await run({action:"search",url:amazon,text:"green shirts"},"Find green shirts at " + amazon);
  assert.deepEqual(calls,[["open",amazon+"s?k=green+shirts"]]);
});

test("a stale view reference follows a unique match, never a replacement, duplicate or submit", async t => {
  t.mock.method(dns, "lookup", async () => [{address:"8.8.8.8"}]);
  const clicked: string[] = [];
  let url = "https://example.org/";
  let type = "button";
  const more = {role:"button",name:"Show more"};
  let refs: Record<string,typeof more> = {e1:more};
  const invoke = async (...args: string[]) => {
    if (args[0] === "snapshot") return JSON.stringify({data:{snapshot:"page",refs}});
    if (args[1] === "url") return url;
    if (args[1] === "attr") return args[3] === "type" ? type : "";
    clicked.push(args.join(" "));
    return "";
  };
  const base = {active:()=>true, prompt:"Show me more"};
  const first = await operate(invoke,"s",{...base,command:{action:"snapshot"}});
  assert.ok("page" in first);
  const click = () => operate(invoke,"s",{...base,page:first.page,command:{action:"click",ref:"e1"}});
  refs = {e1:{role:"button",name:"Submit"},e2:more};
  await click();
  assert.deepEqual(clicked,["click @e2"]);
  type = "submit";
  const changed = await click();
  assert.ok("text" in changed && changed.text.includes("No action taken"));
  type = "button";
  refs.e3 = more;
  await click();
  delete refs.e3;
  url += "another";
  await click();
  assert.deepEqual(clicked,["click @e2"]);
});

test("unnamed filter panels need a known search, a matching text child and matching DOM text", async t => {
  t.mock.method(dns,"lookup",async()=>[{address:"8.8.8.8"}]);
  const base = {active:()=>true,prompt:"Find headphones on https://www.flipkart.com/"};
  let url = "https://www.flipkart.com/search?q=headphones";
  let dom = "BRAND";
  const clicks: string[] = [];
  const invoke = async (...args: string[]) => {
    if (args[1] === "url") return url;
    if (args[0] === "snapshot") return JSON.stringify({data:{
      snapshot:'- generic [ref=e7] clickable [onclick]\n  - StaticText "BRAND"',refs:{e7:{role:"generic"}}
    }});
    if (args[1] === "attr") return "null";
    if (args[1] === "text") return dom;
    clicks.push(args.join(" "));
    return "";
  };
  async function panel() {
    const snap = await operate(invoke,"s",{...base,command:{action:"snapshot"}});
    assert.ok("page" in snap);
    return operate(invoke,"s",{...base,page:snap.page,command:{action:"click",ref:"e7"}});
  }
  assert.ok("page" in await panel());
  dom = "BRAND Buy";
  assert.ok("stamp" in await panel());
  url = "https://www.flipkart.com/checkout";
  await assert.rejects(panel(),/handoff/);
  assert.deepEqual(clicks,["click @e7"]);
});

test("a requested storefront checkbox opens a validated search and preserves other filters", async t => {
  t.mock.method(dns,"lookup",async()=>[{address:"8.8.8.8"}]);
  const base = {active:()=>true,prompt:"Find headphones at https://www.flipkart.com/ by Acme with 4 stars & up"};
  let url = "https://www.flipkart.com/search?q=headphones";
  let panel = "BRAND", name = "Acme";
  const opened: string[] = [];
  const invoke = async (...args: string[]) => {
    if (args[1] === "url") return url;
    if (args[0] === "snapshot") return JSON.stringify({data:{
      snapshot:'- generic [ref=e5] clickable [onclick]\n  - StaticText "' + panel +
        '"\n- checkbox "' + name + '" [checked=false, ref=e6] clickable [cursor:pointer]',
      refs:{e5:{role:"generic"},e6:{role:"checkbox", name}}
    }});
    assert.equal(args[0],"open");
    url = args[1];
    opened.push(url);
    return "";
  };
  async function choose() {
    const snap = await operate(invoke,"s",{...base,command:{action:"snapshot"}});
    assert.ok("page" in snap);
    return operate(invoke,"s",{...base,page:snap.page,command:{action:"click",ref:"e6"}});
  }
  assert.ok("page" in await choose());
  panel = "CUSTOMER RATINGS";
  name = "3★ & above";
  assert.ok("stamp" in await choose());
  name = "4★ & above";
  assert.ok("page" in await choose());
  assert.equal(opened.length,2);
  assert.deepEqual(new URL(url).searchParams.getAll("p[]"),["facets.brand[]=Acme","facets.rating[]=4★ & above"]);
});

test("a category link may retain the exact active search, never extra actions or changed filters", async t => {
  t.mock.method(dns,"lookup",async()=>[{address:"8.8.8.8"}]);
  const base = {active:()=>true,prompt:"Find headphones at https://www.flipkart.com/ by Acme with 4 stars & up"};
  const url = "https://www.flipkart.com/search?q=headphones&p[]=facets.brand[]=Acme&p[]=facets.rating[]=4%E2%98%85+%26+above";
  const path = "/audio/headphones/pr?sid=abc,def&q=headphones&p[]=facets.rating%255B%255D%3D4%25E2%2598%2585%2B%2526%2Babove&p[]=facets.brand%255B%255D%3DAcme&otracker=categorytree";
  let href = path;
  const calls: string[][] = [];
  const invoke = async (...args:string[]) => {
    if (args[1] === "url") return url;
    if (args[0] === "snapshot") return JSON.stringify({data:{snapshot:"categories",refs:{e1:{role:"link",name:"Headphones"}}}});
    if (args[1] === "attr") return href;
    calls.push(args);
    return "";
  };
  const snap = await operate(invoke,"s",{...base,command:{action:"snapshot"}});
  assert.ok("page" in snap);
  const click = () => operate(invoke,"s",{...base,page:snap.page,command:{action:"click",ref:"e1"}});
  assert.ok("page" in await click());
  for (href of [path+"&buy=1",path+"&sid=bad",path.replace("Acme","Other"),path.replace("audio","checkout"),
    path.replace("4%25","3%25"),"https://other.org"+path,path.replace("q=headphones","q=private")]) {
    assert.ok("stamp" in await click());
  }
  assert.deepEqual(calls,[["open","https://www.flipkart.com"+path]]);
});

test("a login popup can be dismissed after a refresh only with the same button context", async t => {
  t.mock.method(dns,"lookup",async()=>[{address:"8.8.8.8"}]);
  const base = {active:()=>true,prompt:"Visit https://www.flipkart.com/"};
  let ref = "e3", context = "Login";
  const calls: string[][] = [];
  const invoke = async (...args:string[]) => {
    if (args[1] === "url") return "https://www.flipkart.com/";
    if (args[0] === "snapshot") return JSON.stringify({data:{
      snapshot:'- generic\n  - button "✕" [ref='+ref+']\n  - StaticText "' + context + '"',
      refs:{[ref]:{role:"button",name:"✕"}}
    }});
    if (args[1] === "attr") return args[3] === "type" ? "button" : "";
    calls.push(args);
    return "";
  };
  const snap = await operate(invoke,"s",{...base,command:{action:"snapshot"}});
  assert.ok("page" in snap);
  const click = () => operate(invoke,"s",{...base,page:snap.page,command:{action:"click",ref:"e3"}});
  ref = "e4";
  assert.ok("page" in await click());
  context = "Cancel booking";
  const result = await click();
  assert.ok("text" in result && result.text.includes("No action taken"));
  assert.deepEqual(calls,[["click","@e4"]]);
});
