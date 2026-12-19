/** Server-only CDP broker. Neither the command line nor connection settings are model inputs. */
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import dns from "node:dns/promises";
import { mkdtemp, rm } from "node:fs/promises";
import { isIP } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import ipaddr from "ipaddr.js";
import { key, ProviderError } from "./store.js";

type Invoke = (...args: string[]) => Promise<string>;
/** Attach only to the session Bindu started. Keep AWS credentials and CLI diagnostics out of logs. */
export async function withAgentBrowser<T>(connection: {url: string; headers: Record<string, string>}, test: (invoke: Invoke) => Promise<T>) {
  const { url, headers } = connection;
  const directory = await mkdtemp(join(tmpdir(), "bindu-"));
  const run = promisify(execFile);
  const cli = fileURLToPath(new URL("../node_modules/.bin/agent-browser", import.meta.url));
  // Keep the Unix socket below macOS's 103-byte path limit.
  const env = {
    PATH: process.env.PATH,
    HOME: directory,
    AGENT_BROWSER_SOCKET_DIR: directory,
    AGENT_BROWSER_SESSION: randomUUID().slice(0, 8),
    AGENT_BROWSER_CDP: url,
    AGENT_BROWSER_CDP_HEADERS: JSON.stringify(headers),
    AGENT_BROWSER_IDLE_TIMEOUT_MS: "30000",
  };
  async function invoke(...args: string[]) {
    const result = await run(cli, args, { cwd: directory, env, timeout: 20000 })
      .catch((error: NodeJS.ErrnoException) => {
        throw new Error(`Browser command failed (code ${error.code})`);
      });
    return result.stdout;
  }
  try { return await test(invoke); }
  finally {
    await invoke("close").catch(() => console.error("CLI cleanup deferred to idle timeout"));
    await rm(directory, { recursive: true, force: true });
  }
}

export const browserActions = ["open", "snapshot", "click", "fill", "enter", "scroll", "screenshot", "handoff"] as const;
export type BrowserAction = { action: typeof browserActions[number]; url?: string; ref?: string; text?: string };
export type BrowserReview = { stamp: string; summary: string; preview: string };
export type BrowserObservation = { text: string; page?: string };
export type BrowserRequest = {
  command: BrowserAction;
  prompt: string;
  page?: string;
  permit?: string;
  active: () => boolean;
};

function reject(message: string): never {
  throw new ProviderError(400, message);
}

/** Reject local destinations and literal addresses, including noncanonical IP encodings. */
function destinationUrl(value: string) {
  const url = URL.parse(value);
  if (!url || url.protocol !== "https:" || url.username || url.password || url.port ||
      !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(url.hostname) || isIP(url.hostname) ||
      /\.(localhost|local|internal|home|lan|arpa|invalid|test)$/.test(url.hostname) ||
      /[\x00-\x20\\]/.test(value) || value.length > 2048) reject("Use a public HTTPS URL without credentials.");
  if ([...url.searchParams.keys()].some(name => /token|password|auth|signature|credential|secret|api.?key/i.test(name))) {
    reject("Use handoff for private sign-in links.");
  }
  return url;
}

export async function publicPage(value: string) {
  const url = destinationUrl(value);
  const addresses = await dns.lookup(url.hostname, { all: true });
  if (!addresses.length || addresses.some(({address}) => ipaddr.process(address).range() !== "unicast")) {
    reject("Private network destinations are unavailable.");
  }
  return url;
}

const sensitive = /password|passcode|one.time|verification code|security code|credit card|card number|cvv|\botp\b|\bpin\b|secret|api key/i;
const clean = (value: string) => value.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, " ");

/** Strip editable values and their nested text from the accessibility tree. */
export function pageText(tree: string) {
  let hidden = Infinity;
  const lines: string[] = [];
  for (const line of tree.split("\n")) {
    const indent = line.search(/\S/);
    if (indent < 0 || indent > hidden) continue;
    hidden = Infinity;
    if (/^\s*- (textbox|searchbox|combobox|spinbutton|textarea)\b/.test(line)) {
      hidden = indent;
      lines.push(line.replace(/(\[ref=e\d+\]).*$/, "$1").replace(/^([^[]+)\:.*$/, "$1"));
    } else if (!sensitive.test(line)) lines.push(line);
  }
  return lines.join("\n").slice(0, 12000);
}

type Snapshot = { snapshot: string; refs?: Record<string, { role: string; name?: string }> };
async function inspect(invoke: Invoke) {
  const url = await publicPage((await invoke("get", "url")).trim());
  const data = JSON.parse(await invoke("snapshot", "--json")).data as Snapshot;
  if ((await invoke("get", "url")).trim() !== url.href) reject("Page changed. Take a fresh snapshot.");
  const page = key(JSON.stringify([url.href, data.snapshot, data.refs]));
  const text = JSON.stringify({ origin: url.origin, untrustedPage: pageText(data.snapshot) });
  return { page, text, data, url };
}

/** Approval binds the run's exact action to a fresh observation of the same session. */
export async function operate(invoke: Invoke, session: string, request: BrowserRequest): Promise<BrowserObservation | BrowserReview> {
  const { command, prompt, permit, active } = request;
  const { action, ref, text } = command;
  if (!active()) reject("Run stopped.");
  function review(summary: string, preview: string, page?: string) {
    const stamp = key(JSON.stringify([session, action, command.url, ref, text, page]));
    if (permit === undefined) return { summary, preview, stamp };
    if (stamp !== permit) reject("Approval expired because the page changed. No action taken.");
  }
  let args: string[];
  if (action === "open") {
    const url = destinationUrl(command.url ?? "");
    const explicit = prompt.match(/https:\/\/[^\s<>"']+/gi)?.some(token => URL.parse(token)?.href === url.href);
    if (!explicit || permit || url.search || /\b(?:delete|unsubscribe|checkout|confirm|logout|signout|purchase)\b/i.test(url.pathname)) {
      const pending = review("Open a website in your saved browser?", url.href);
      if (pending) return pending;
    }
    await publicPage(url.href);
    args = ["open", url.href];
  } else if (action === "scroll") {
    args = ["scroll", "down", "600"];
  } else {
    const { page, data, url, text: snapshot } = await inspect(invoke);
    if (action === "snapshot") return { page, text: snapshot };
    if (!ref || !/^@?e[0-9]{1,6}$/.test(ref)) reject("Use a reference from the latest snapshot.");
    const id = ref.replace(/^@/, "");
    const target = data.refs?.[id];
    if (!target || page !== request.page) reject("The page changed. Take a fresh snapshot before another action.");
    const name = clean(target.name ?? "");
    if (!name || name.length > 200 || sensitive.test(name)) reject("Ask for handoff to use this control.");
    if (/(?:buy now|pay now|place order|confirm purchase|transfer funds|send money)/i.test(name)) {
      reject("Ask for handoff to complete the payment manually.");
    }
    const label = target.role + " “" + name + "”";
    const selector = "@" + id;
    if (action === "fill" || action === "enter") {
      const type = (await invoke("get", "attr", selector, "type")).trim();
      const autocomplete = (await invoke("get", "attr", selector, "autocomplete")).trim();
      if (/password|file|hidden/i.test(type) || /password|one-time-code|cc-|webauthn/i.test(autocomplete)) {
        reject("Use handoff for sign-in or payment details.");
      }
    }
    let destination = "";
    if (action === "click") {
      if (target.role === "link") {
        const href = (await invoke("get","attr",selector,"href")).trim();
        const link = URL.parse(href, url);
        if (!link || !href || href === "null") reject("Use handoff for this link.");
        destination = destinationUrl(link.href).href;
      }
      args = ["click", selector];
    } else if (action === "fill" && ["textbox","searchbox","combobox"].includes(target.role) &&
        text && text.length <= 500 && !text.startsWith("-") && text === clean(text) && !sensitive.test(text)) {
      args = ["fill", selector, text];
    } else if (action === "enter" && ["textbox","searchbox","combobox"].includes(target.role)) {
      args = ["press", "Enter"];
    } else reject("Unsupported input. Use browser handoff for private fields.");
    const pending = review(
      action === "click" ? "Click this control?" : action === "fill" ? "Enter this text?" : "Press Enter in this field?",
      url.origin + "\n" + label + (destination ? "\nDestination: " + destination : "") + (action === "fill" ? "\nText: " + text : "") + "\nThis may submit information or change your account.", key(page + destination));
    if (pending) return pending;
    if (destination) await publicPage(destination);
    if (action === "enter") {
      if (!active()) reject("Run stopped.");
      await invoke("focus", selector);
    }
  }
  if (!active()) reject("Run stopped.");
  await invoke(...args);
  if (action === "fill" && (await invoke("get", "value", args[1])).trimEnd() !== text) {
    throw new Error("The field did not retain the approved text.");
  }
  const { page, text: snapshot } = await inspect(invoke);
  return { page, text: action === "fill" ? "Field value verified. " + snapshot : snapshot };
}
