"use client";
/** Bot navigation, settings and one chat per bot, adapted from Companion's shell. */
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import Link, { type LinkProps } from "next/link";
import { usePathname } from "next/navigation";
import { CalendarClock, Menu, Search, Plus, Settings2, LogOut, ChartColumn } from "lucide-react";
import { createApi, botPath, post, patch, message } from "@/lib/api";
import type { Bot } from "@/lib/contracts";
import type { Account, ClientAuth } from "@/lib/supabase/gate";
import { signOut } from "@/app/auth/actions";
import { BinduMark, BotPortrait } from "./bindu-art";
import { AvatarPicker, BotAvatar, suggestedAvatar } from "./bot-avatar";
import { defaultAvatar, type BotAvatar as ChosenAvatar } from "@bindu/contracts/avatar";
import { useSwipeable } from "react-swipeable";
import { useWebHaptics } from "web-haptics/react";
import { ConnectionPanel } from "./connection-panel";
import { UsageDialog } from "./usage-dialog";
import { Chat } from "./chat";
import { ThemeToggle } from "./theme-toggle";
import { Button } from "./ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "./ui/dropdown-menu";
import { Input } from "./ui/input";
import { Textarea } from "./ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "./ui/dialog";
import { cn } from "@/lib/utils";

export function BotShell({ account, clientAuth }: { account: Account; clientAuth: ClientAuth }) {
  const api = useMemo(() => createApi(clientAuth), [clientAuth]);
  const [bots, setBots] = useState<Bot[]>();
  const [error, setError] = useState<string>();
  const [modal, setModal] = useState<"new" | "edit" | null>(null);
  const [usageOpen, setUsageOpen] = useState(false);
  const [schedules, setSchedules] = useState(false);
  const pathname = usePathname();
  const [sidebar, setSidebar] = useState(pathname === "/");
  const [previews, setPreviews] = useState<Record<string, string>>({});
  const active = pathname === "/" ? bots?.[0] : bots?.find((bot) => botPath(bot.id) === pathname);
  const [query, setQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const searchButton = useRef<HTMLButtonElement>(null);
  const { trigger } = useWebHaptics();
  const filtered = bots?.filter((bot) => bot.name.toLowerCase().includes(query.trim().toLowerCase()));

  function showBots(open: boolean) {
    void trigger("selection");
    setSidebar(open);
    setQuery("");
    setSearchOpen(false);
    if (open) setSchedules(false);
  }
  const swipe = useSwipeable({
    delta: 60,
    swipeDuration: 700,
    onSwiped: ({ dir, absX, absY, event }) => {
      if (!window.matchMedia("(width < 48rem)").matches || absX < absY * 2) return;
      if (event.target instanceof Element && event.target.closest("input, textarea, pre, table, [role=dialog]")) return;
      if (dir === "Right" && !sidebar) showBots(true);
      if (dir === "Left" && sidebar && active) showBots(false);
    },
  });

  // Both routes share this authenticated shell. Next syncs usePathname with native
  // history, including Back and Forward, without replacing the bot list.
  function navigate(path: string) {
    showBots(path === "/");
    if (pathname !== path) window.history.pushState(null, "", path);
  }

  function shellLink(href: string): LinkProps {
    return {
      href,
      prefetch: false,
      onNavigate(event) {
        event.preventDefault();
        navigate(href);
      },
    };
  }

  useEffect(() => {
    let live = true;
    void api.json<Bot[]>("/bots").then(
      (rows) => { if (live) { setBots(rows); setError(undefined); } },
      (cause) => { if (live) setError(message(cause)); },
    );
    return () => { live = false; };
  }, [api]);

  async function save(name: string, instructions: string, avatar: ChosenAvatar) {
    if (modal === "edit" && active) {
      const updated = await api.json<Bot>(botPath(active.id), patch({ name, instructions, avatar }));
      setBots((previous) => previous?.map((bot) => bot.id === updated.id ? updated : bot));
    } else {
      const created = await api.json<Bot>("/bots", post({ name, instructions, avatar }));
      setBots((previous) => [...(previous ?? []), created]);
      navigate(botPath(created.id));
    }
    setModal(null);
  }

  const displayName = account.name || account.label;
  const initial = displayName[0]?.toUpperCase();
  const profile = (mobile: boolean) => (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button aria-label="Profile" variant="ghost" className={mobile ? "size-11 rounded-full bg-secondary p-0 md:hidden" : "hidden h-11 min-w-0 flex-1 justify-start gap-2.5 rounded-full px-1 md:flex"}>
          <span className="flex size-8 shrink-0 items-center justify-center rounded-full md:bg-sidebar-accent">{initial}</span>
          {!mobile && <span className="truncate text-sm">{displayName}</span>}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-56">
        <DropdownMenuLabel className="break-all">
          {account.name && <div>{account.name}</div>}
          <div className="text-muted-foreground">{account.label}</div>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem className="min-h-11" onSelect={() => setUsageOpen(true)}><ChartColumn /> Usage</DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem className="min-h-11" onSelect={() => void signOut()}><LogOut /> Sign out</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
  const search = (
    <label className="relative min-w-0 flex-1">
      <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
      <Input type="search" aria-label="Search bots" placeholder="Search bots" value={query}
        autoFocus={searchOpen} className="h-11 rounded-full bg-background pl-9 md:h-10"
        onChange={(event) => {
          setQuery(event.target.value);
          setSearchOpen(true);
        }}
        onKeyDown={(event) => {
          if (event.key !== "Escape") return;
          setQuery("");
          setSearchOpen(false);
          searchButton.current?.focus();
        }}
      />
    </label>
  );

  return <div {...swipe} className="bot-shell flex h-dvh overflow-hidden max-md:touch-pan-y max-md:touch-pinch-zoom">
    <nav aria-label="Bots" className={cn("max-md:fixed max-md:inset-0 max-md:z-30 max-md:motion-safe:animate-[show-bots_180ms_ease-out] flex w-full shrink-0 flex-col bg-sidebar text-sidebar-foreground md:w-64 md:border-r lg:w-72 xl:w-[19rem]", !sidebar && "max-md:hidden")}>
      <div className="flex shrink-0 items-center justify-between gap-2 p-3 md:py-4 md:pl-5">
        {profile(true)}
        <Link {...shellLink("/")} className="bindu-wordmark flex items-center gap-2 max-md:mr-auto"><BinduMark />Bindu</Link>
        <div className="flex gap-2">
          <ThemeToggle className="size-11 md:hidden" />
          <Button ref={searchButton} aria-label="Search bots" aria-expanded={searchOpen} variant="outline" size="icon-lg" className="hidden size-10 rounded-full md:inline-flex"
            onClick={() => { setQuery(""); setSearchOpen(!searchOpen); }}>
            <Search className="size-5" />
          </Button>
          <Button aria-label="New bot" variant="outline" size="icon-lg" className="size-11 rounded-full md:size-10" onClick={() => setModal("new")}><Plus className="size-5" /></Button>
        </div>
      </div>
      {searchOpen && <div className="hidden px-3 pb-2 md:flex">{search}</div>}
      <div className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto px-2.5 pt-1 [scrollbar-width:thin]">
        {filtered?.map((bot) => <Link key={bot.id} {...shellLink(botPath(bot.id))} aria-current={bot.id === active?.id ? "page" : undefined} className="flex min-w-0 shrink-0 items-center gap-2.5 rounded-2xl px-2.5 py-2.5 hover:bg-sidebar-accent/65 aria-[current=page]:bg-sidebar-accent focus-visible:-outline-offset-2">
          <BotAvatar avatar={bot.avatar ?? defaultAvatar} size={48} />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[15px] font-semibold tracking-tight">{bot.name}</span>
            {previews[bot.id] && <span className="block truncate text-sm text-muted-foreground">{previews[bot.id]}</span>}
          </span>
        </Link>)}
        {error && <p role="alert" className="p-3 text-sm text-destructive md:hidden">{error}</p>}
        {bots && bots.length > 0 && !filtered?.length && <p role="status" className="p-3 text-sm text-muted-foreground">No matching bots</p>}
        {bots?.length === 0 && <div className="mx-auto my-auto px-6 text-center md:hidden">
          <BotPortrait><BotAvatar avatar={suggestedAvatar(0)} size={88} /></BotPortrait>
          <h2 className="greeting">Create your first bot</h2>
          <p className="mt-3 text-sm text-muted-foreground">Tap + to choose a name and avatar.</p>
        </div>}
        <div aria-hidden className="landscape mx-auto mt-auto w-full max-w-80 shrink-0" />
      </div>
      <div className="flex items-center gap-2 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] md:mx-3 md:border-t md:px-0">
        <div className="flex min-w-0 flex-1 md:hidden">{search}</div>
        {profile(false)}
        <ConnectionPanel api={api} fixture={clientAuth.mode === "fixture"} />
      </div>
    </nav>
    <section className={cn("flex min-w-0 flex-1 flex-col", sidebar && "max-md:invisible")}>
      <header className="flex h-16 shrink-0 items-center gap-1 px-2 md:h-[72px] md:px-5">
        <Button variant="ghost" aria-label="Open navigation" size="icon-lg" className="size-11 rounded-full md:hidden" onClick={() => showBots(true)}><Menu /></Button>
        {active && <>
          <button aria-expanded={schedules} aria-label={`Schedules for ${active.name}`} title="Schedules and screen"
            className="flex min-w-0 items-center gap-1.5 rounded-full py-1 pr-1 pl-1 sm:gap-2 sm:pr-3 hover:bg-muted aria-expanded:bg-muted"
            onClick={() => setSchedules((open) => !open)}>
            <BotAvatar avatar={active.avatar ?? defaultAvatar} size={36} followPointer={false} />
            <h1 className="truncate text-[15px] font-semibold tracking-tight sm:text-base">{active.name}</h1>
            <CalendarClock className="size-4 shrink-0 text-muted-foreground max-[380px]:hidden" />
          </button>
          <Button aria-label="Bot settings" title="Bot settings" variant="ghost" size="icon-lg" className="size-11 rounded-full sm:size-9" onClick={() => setModal("edit")}>
            <Settings2 className="size-[18px]" />
          </Button>
        </>}
        <ThemeToggle className="ml-auto" />
      </header>
      {error ? <p role="alert" className="px-5 py-3 text-sm text-destructive">{error}</p> : null}
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        {active ? <Chat key={active.id} api={api} bot={active} fixture={clientAuth.mode === "fixture"} showDetails={schedules} onCloseDetails={() => setSchedules(false)} onPreview={(preview) => setPreviews((previous) => ({ ...previous, [active.id]: preview }))} /> :
          <main className="flex min-w-0 flex-1 flex-col items-center justify-center gap-4 overflow-y-auto p-6 text-center">
            <BotPortrait><BotAvatar avatar={suggestedAvatar(0)} size={104} /></BotPortrait>
            {bots === undefined ? <p className="text-sm text-muted-foreground">{error ? "Could not open Bindu." : "Loading your bots…"}</p> : pathname !== "/" ? <><h2 className="font-semibold">Bot not found</h2><Link {...shellLink("/")} className="text-sm underline">Return to your bots</Link></> :
              <div><h2 className="greeting">Create your first bot</h2>
                <p className="mt-3 max-w-sm text-muted-foreground">Give it a name and a job. It can keep working even when you close this tab.</p>
                <Button className="mt-6 h-11 rounded-full px-5" onClick={() => setModal("new")}><Plus /> Get started</Button>
              </div>
            }
          </main>}
      </div>
    </section>
    {usageOpen && <UsageDialog api={api} onClose={() => setUsageOpen(false)} />}
    {modal && <BotForm key={modal === "edit" ? active?.id : modal} existing={modal === "edit" ? active : undefined} botCount={bots?.length ?? 0} onSave={save} onClose={() => setModal(null)} />}
  </div>;
}

function BotForm({ existing, botCount, onSave, onClose }: { existing?: Bot; botCount: number; onSave: (name: string, instructions: string, avatar: ChosenAvatar) => Promise<void>; onClose: () => void }) {
  const [name, setName] = useState(existing?.name ?? "");
  const [avatar, setAvatar] = useState(() => existing ? existing.avatar ?? defaultAvatar : suggestedAvatar(botCount));
  const [instructions, setInstructions] = useState(existing?.instructions ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!name.trim() || busy) return;
    setBusy(true); setError(undefined);
    try { await onSave(name.trim(), instructions.trim(), avatar); }
    catch (cause) { setError(message(cause)); setBusy(false); }
  }
  return <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
    <DialogContent className="max-h-[calc(100svh-2rem)] overflow-y-auto rounded-3xl sm:max-w-lg sm:p-6">
      <DialogHeader><DialogTitle>{existing ? "Bot settings" : "New bot"}</DialogTitle><DialogDescription>Choose an avatar, name and optional instructions.</DialogDescription></DialogHeader>
      <form className="grid min-w-0 grid-cols-1 gap-2" onSubmit={submit}>
        <AvatarPicker avatar={avatar} onChange={setAvatar} disabled={busy} previewSize={96} />
        <label htmlFor="bot-name" className="font-medium">Name</label><Input id="bot-name" value={name} onChange={(event) => setName(event.target.value)} required maxLength={80} />
        <label htmlFor="bot-instructions" className="font-medium">Instructions <span className="text-muted-foreground font-normal">(optional)</span></label><Textarea id="bot-instructions" value={instructions} onChange={(event) => setInstructions(event.target.value)} maxLength={20000} placeholder="How should your bot help?" />
        {error && <p role="alert" className="text-destructive">{error}</p>}
        <Button type="submit" className="mt-2 h-11 rounded-full" disabled={busy || !name.trim()}>{busy ? "Saving…" : existing ? "Save settings" : "Create bot"}</Button>
      </form>
    </DialogContent>
  </Dialog>;
}
