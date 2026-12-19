"use client";

/** Shared account controls for the app directory and durable chat cards. */
import Image from "next/image";
import { useCallback, useEffect, useRef, useState } from "react";
import { Check, Inbox, LoaderCircle, RefreshCw } from "lucide-react";
import type { Connection, ManagedApp, QuestionAnswer, UserQuestion } from "@bindu/contracts";
import { type ApiClient, message, post } from "@/lib/api";
import { AppSparkle, PenCheck } from "./bindu-art";
import { AppActionPreview } from "./app-action-preview";
import { Button } from "./ui/button";

const bundled = new Map([
  ["gmail", "Search messages and draft replies"],
  ["googlecalendar", "Check availability and plan events"],
  ["googledrive", "Find files and shared folders"],
  ["googlesheets", "Read ranges and update spreadsheets"],
  ["notion", "Search pages and organize notes"],
  ["linear", "Track issues and manage projects"],
  ["slack", "Search conversations and post updates"],
  ["figma", "Explore designs and review comments"],
]);

export function AppIcon({ app, small = false }: { app: ManagedApp; small?: boolean }) {
  const [failed, setFailed] = useState(false);
  const src = bundled.has(app.slug) ? `/art/apps/${app.slug}.svg` : `https://logos.composio.dev/api/${encodeURIComponent(app.slug)}`;
  return <span aria-hidden className={`flex shrink-0 items-center justify-center bg-white text-neutral-800 ring-1 ring-black/10 dark:ring-white/10 ${small ? "size-6 rounded-[7px] p-1" : "size-11 rounded-xl p-2 md:size-12"}`}>
    {app.slug === "fixture-inbox" ? <Inbox /> : failed ? app.name[0] :
      <Image alt="" unoptimized referrerPolicy="no-referrer" width={32} height={32} className="size-full object-contain" src={src} onError={() => setFailed(true)} />}
  </span>;
}

function authorization(link?: string) {
  if (!link || !URL.canParse(link)) return;
  const url = new URL(link);
  if (url.protocol === "https:" && !url.username && !url.password && ["connect.composio.dev","app.composio.dev"].includes(url.host)) return link;
}

/** Refresh on return from OAuth and while authorization is pending. Never put links in chat history. */
export function useConnections(api: ApiClient, enabled = true, filter = "") {
  const [rows, setRows] = useState<Connection[]>();
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState<string>();
  const generation = useRef(0);
  const refresh = useCallback(async () => {
    const id = ++generation.current;
    try {
      const next = await api.json<Connection[]>("/connections" + filter);
      if (generation.current === id) { setRows(next); setError(undefined); }
    } catch (cause) { if (generation.current === id) setError(message(cause)); }
  }, [api, filter]);
  useEffect(() => {
    if (!enabled) return;
    const initial = setTimeout(refresh, 0);
    window.addEventListener("focus", refresh);
    return () => { clearTimeout(initial); window.removeEventListener("focus", refresh); };
  }, [enabled, refresh]);
  const waiting = rows?.some(row => row.status === "pending");
  useEffect(() => {
    if (!enabled || !waiting) return;
    const interval = setInterval(() => { if (!document.hidden) void refresh(); }, 4000);
    return () => clearInterval(interval);
  }, [enabled, waiting, refresh]);

  async function change(app: ManagedApp, revoke?: Connection) {
    setBusy(app.slug);
    setError(undefined);
    // Reserve a tab during the click gesture. If blocked, the pending row still has a real link.
    const tab = !revoke && app.slug !== "fixture-inbox" ? window.open("about:blank", "_blank") : null;
    if (tab) tab.opener = null;
    try {
      const next = revoke ? await api.json<Connection>(`/connections/${encodeURIComponent(revoke.id)}/revoke`, post())
        : await api.json<Connection>("/connections/connect", post({app: app.slug}));
      ++generation.current;
      setRows(previous => [...(previous ?? []).filter(row => row.app !== next.app), next]);
      const url = authorization(next.connectLink);
      if (url && tab) tab.location.replace(url);
      else tab?.close();
    } catch (cause) { tab?.close(); setError(message(cause)); }
    finally { setBusy(undefined); }
  }
  return {rows, error, busy, change, refresh};
}

export function AppRow({app, state, chat = false}: {app: ManagedApp; state: ReturnType<typeof useConnections>; chat?: boolean}) {
  const row = state.rows?.find(item => item.app === app.slug);
  const url = authorization(row?.connectLink);
  const connected = row?.status === "connected";
  const label = app.slug === "fixture-inbox" ? "demo inbox" : app.name;
  return <div className="flex min-w-0 items-center gap-3">
    <AppIcon app={app}/>
    <div className="min-w-0 flex-1">
      <h3 className="truncate text-[15px] font-medium">{app.name}{connected && app.slug === "fixture-inbox" && " · connected"}</h3>
      {!chat && <p title={app.description} className="truncate text-sm text-muted-foreground">{bundled.get(app.slug) ?? app.description}</p>}
    </div>
    {connected ? chat ? <span className="flex items-center gap-1 text-muted-foreground"><PenCheck/>Connected</span> :
      <Button disabled={!!state.busy} variant="outline" className="h-10 rounded-full px-4" aria-label={`Disconnect ${label}`} onClick={() => void state.change(app, row)}>Disconnect</Button>
      : row?.status === "pending" && url ? <div className="flex items-center gap-1">
        <Button variant="secondary" className="h-10 rounded-full bg-foreground/[0.065] px-4 hover:bg-foreground/10" asChild>
          <a aria-label={`Authorize ${label}`} href={url} target="_blank" rel="noopener noreferrer">Authorize ↗</a>
        </Button>
        <Button variant="ghost" className="size-9 rounded-full" aria-label="Check connection" onClick={() => void state.refresh()}><RefreshCw/></Button>
      </div> :
      <Button aria-label={`Connect ${label}`} disabled={!!state.busy || !state.rows} variant="secondary" className="h-10 rounded-full bg-foreground/[0.065] px-4 hover:bg-foreground/10" onClick={() => void state.change(app)}>
        {state.busy === app.slug && <LoaderCircle className="animate-spin"/>}{row?.status === "revoked" ? "Reconnect" : "Connect"}
      </Button>}
  </div>;
}

/** Only the server can confirm a connection or bind a decision to the sleeping tool. */
export function AppQuestion({api, item, answer, active, submit}: {
  api: ApiClient; item: UserQuestion; answer?: QuestionAnswer; active: boolean; submit: (value: QuestionAnswer) => Promise<unknown>;
}) {
  const apps = item.apps!;
  const waiting = active && !answer;
  const state = useConnections(api, waiting && !item.action, "?" + new URLSearchParams(apps.map(app => ["app", app.slug])));
  const ready = waiting && !item.action && apps.every(app => state.rows?.some(row => row.app === app.slug && row.status === "connected"));
  const [error, setError] = useState<string>();
  const [sending, setSending] = useState(false);
  const sent = useRef(false);
  const send = useCallback(async (choice: string) => {
    if (sent.current) return;
    sent.current = true;
    setSending(true);
    try { await submit({choices: [choice]}); }
    catch (cause) { setError(message(cause)); sent.current = false; setSending(false); }
  }, [submit]);
  useEffect(() => {
    if (!ready || error) return;
    const resume = setTimeout(() => void send("Connected"), 0);
    return () => clearTimeout(resume);
  }, [ready, error, send]);
  return <section className="w-full max-w-md space-y-3 rounded-2xl border bg-card p-4 text-sm">
    {item.action ? <>
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        {apps.map(app => <span key={app.slug} className="flex items-center gap-2"><AppIcon app={app} small/>{app.name}</span>)}
        <span className="ml-auto flex items-center gap-1">
          {waiting ? "Needs approval" : answer?.choices[0] === "Approve" ? <><Check className="size-3.5"/>Approved</> :
            answer?.choices[0] === "Deny" ? "Denied" : "Inactive"}
        </span>
      </div>
      <h3 className="text-[15px] font-medium wrap-anywhere">{item.question}</h3>
      <AppActionPreview action={item.action}/>
    </> : <>
      <h3 className="flex items-center gap-2 font-medium">
        {waiting ? item.question : "App connection"}
        {waiting && <AppSparkle/>}
      </h3>
      {apps.map(app => waiting ? <AppRow key={app.slug} app={app} state={state} chat/> :
        <div key={app.slug} className="flex items-center gap-2"><AppIcon app={app} small/>{app.name}</div>)}
    </>}
    {waiting && item.externalReview ? <p>Waiting for external approval.</p> : waiting ? <div className="flex gap-2">
      {item.options.filter(choice => choice !== "Connected" || (ready && error)).map(choice =>
        <Button key={choice} variant={choice === "Approve" ? "default" : "outline"} disabled={sending} onClick={() => void send(choice)}>{choice === "Connected" ? "Continue" : choice}</Button>)}
    </div> : !item.action && <p className="flex items-center gap-1 text-muted-foreground">
      {answer?.choices[0] === "Connected" && <PenCheck/>}{answer?.choices[0] ?? "Inactive"}
    </p>}
    {waiting && (error || state.error) && <p role="alert" className="text-destructive">{error || state.error}</p>}
  </section>;
}
