"use client";

/** Three public introductions share the same product examples and routes into chat. */
import Link from "next/link";
import { useState } from "react";
import { ArrowDown, ArrowRight, ArrowUpRight, Check, ChevronDown, Menu, Plus, X } from "lucide-react";
import { Doodle, Hills, PencilDefs, Plane, Stamp } from "./art";
import { ProductTour } from "./features";
import { Cinema, PromptBook } from "./examples";
import "./home.css";
import "./tour.css";
import "./features.css";

const designs = { meadow: "Meadow", postcard: "Postcard", "roll-call": "Roll Call" };
type Design = keyof typeof designs;
const bots = [
  { id: "mango", name: "Inbox", job: "Sort my inbox", heading: "Start with what needs you.",
    description: "Pull together your inbox, Slack mentions and calendar. Your bot can flag what needs an answer and show you a draft to review.",
    prompt: "What needs a reply this morning?",
    reply: "Mira needs a headcount for pottery this weekend. Everyone else has confirmed. Shall I draft a reply for six?",
    action: "Draft a reply", result: "Here’s a draft for you to review. “Hi Mira, all six of us are in for Saturday. See you there!”" },
  { id: "marigold", name: "Research", job: "Check for updates", heading: "Skip the daily refresh.",
    description: "Give a bot a recurring job in plain language. It can check a site on a schedule and leave the result in chat, even with your laptop closed.",
    prompt: "Check the ceramics studio every Friday for weekend classes.",
    reply: "The Saturday wheel class just opened up. There are six spots left. Want to see the schedule?",
    action: "Show the details", result: "Saturday, 11 am to 1 pm. Clay and firing are included. The booking page is open for you to review." },
  { id: "summit", name: "Travel", job: "Plan a trip", heading: "Take the wheel when you like.",
    description: "Watch your travel bot browse, step in to sign in or change a search, then hand the browser back. You can revisit its screenshots in chat.",
    prompt: "Find a quiet weekend near Bengaluru. No car, please.",
    reply: "How about Mysuru by train? You could walk the old market on Saturday and visit the lake on Sunday.",
    action: "Plan Sunday", result: "Start with a walk at Kukkarahalli Lake, then stop for dosa in Vontikoppal. I’d leave the afternoon open for the train home." },
] as const;

const questions = [
  ["What’s a Bindu bot?", "It’s a personal AI assistant you give a name, a job and a chat of its own. You can keep travel plans in one conversation and your reading list in another."],
  ["How do I get started?", "Sign in, create a bot and give it a name. Tell it what you’d like help with in chat. Connect the apps it needs from the bot list."],
  ["Do I have to keep Bindu open?", "You can close the tab. Your bots keep working and scheduled tasks run when they’re due. Open the conversation to see what happened."],
  ["How do I give a bot a recurring job?", "Tell it what to do and when, like “Check the studio timetable every Friday morning.” Tap the bot’s name in chat to see or pause its schedules."],
  ["How do apps work together?", "Connect the accounts you want to use from Apps. Then ask a bot to do something across them, like turn feedback from Slack into Linear issues or bring Notion notes to your next meeting. The examples here use sample data."],
  ["Can I give different bots different instructions?", "Yes. Give each bot a job when you create it. Tell a travel planner to favour trains and a writing buddy to keep your drafts short. Each bot has its own conversation and schedules."],
  ["Can I see what my bot is doing?", "Open the bot’s screen to watch it browse. You can take control, make a change and hand it back. When a bot asks for your approval, you can accept or decline in chat."],
];

function Brand() {
  return <a href="#top" className="home-brand"><span aria-hidden />Bindu</a>;
}

function Start({ label = "Get started" }: {label?: string}) {
  return <Link className="home-start" href="/sign-in">{label} <ArrowRight size={20} /></Link>;
}

function Navigation({ design }: {design: Design}) {
  const [open, setOpen] = useState(false);
  return <header className="home-nav" onKeyDown={e => { if (e.key === "Escape") setOpen(false); }}>
    <Brand />
    <button className="home-menu" type="button" aria-label={open ? "Close menu" : "Open menu"} aria-controls="home-links" aria-expanded={open} onClick={() => setOpen(!open)}>
      {open ? <X /> : <Menu />}
    </button>
    <nav aria-label="Main" id="home-links" data-open={open} onClick={() => setOpen(false)}>
      {design === "meadow" && <a href="#bots">Meet the bots</a>}
      <a href="#features">Features</a>
      <a href="#demo">Try Bindu</a>
      <a href="#ideas">Use cases</a>
      <a href="#faq">FAQ</a>
    </nav>
    <Link className="home-sign" href="/sign-in">Sign in <ArrowUpRight size={17}/></Link>
  </header>;
}

function Underline({ children }: { children: string }) {
  return <span className="hand-line">{children}
    <svg viewBox="0 0 245 22" preserveAspectRatio="none" aria-hidden>
      <path d="M2 15C55 1 179-2 243 10Q244 14 237 14C169 6 75 9 5 20Z"/>
      <path d="M22 21Q107 5 223 16Q88 10 22 21Z"/>
    </svg>
  </span>;
}

/** Each example is a self-contained, scripted exchange. Nothing is sent to a provider. */
function Exchange({ index }: {index: number}) {
  const bot = bots[index];
  const [answered, setAnswered] = useState(false);
  return <div className="home-exchange">
    <div className="exchange-top"><Doodle bot={bot.id}/><strong>{bot.name}</strong><span>Example chat</span></div>
    <p className="from-you">{bot.prompt}</p>
    <p className="from-bot">{bot.reply}</p>
    <div aria-live="polite">{answered && <p className="from-bot reply">{bot.result}</p>}</div>
    <button className="home-reply" onClick={() => setAnswered(!answered)}>
      {answered ? "Start over" : bot.action} <ArrowRight size={17} />
    </button>
  </div>;
}

function Day({ index, choose }: { index: number; choose: (n: number) => void }) {
  return <section className="home-section day" id="how">
    <div>
      <h2>A day with Bindu</h2>
      {bots.map((bot, i) => <div className="day-part" key={bot.id}>
        <button aria-expanded={index === i} onClick={() => choose(i)}>
          <span>{["8 am","Noon","6 pm"][i]}</span>{bot.job}<ChevronDown size={19}/>
        </button>
        {index === i && <p>{bot.description}</p>}
      </div>)}
    </div>
    <Exchange key={index} index={index}/>
  </section>;
}

function Meadow() {
  const [night, setNight] = useState(false);
  const [index, choose] = useState(0);
  const [flights, launch] = useState(0);
  return <>
    <div className="meadow-sky" data-night={night}>
      <Navigation design="meadow" />
      <div className="meadow-lead">
        <button className="home-sun" aria-label="Toggle night sky" aria-pressed={night} onClick={() => setNight(!night)}>
          <span className="sun-face"/>
          <svg aria-hidden viewBox="0 0 110 110" fill="var(--lemon)" strokeWidth="2">
            <path d="M56 9C6 38 56 101 97 64C89 115 11 107 12 54Q14 13 56 9Z"/>
            <path d="M27 58v7m12-5v7m-11 5q4 5 8 1" strokeWidth="3"/>
            <path d="M78 10l4 12 12 4-12 3-4 13-4-12-11-4 11-3Z"/>
          </svg>
        </button>
        <button aria-label="Fly the paper plane" className="home-plane" onClick={() => launch(flights+1)}>
          <span key={flights} className={flights ? "flying" : ""}><Plane /></span>
          {flights > 0 && <small key={`message-${flights}`}>{["Special delivery!", "Air mail!", "One more loop?"][(flights-1)%3]}</small>}
        </button>
        <h1>Your own little<br/>team of <Underline>bots.</Underline></h1>
        <p>Ask one AI bot to sort your inbox and another to plan a trip. They keep working while you’re away.</p>
        <div className="home-actions"><Start/><a className="how-link" href="#demo">Try the demo <ArrowDown size={17}/></a></div>
      </div>
      <div className="panorama" id="bots">
        <Hills />
        {bots.map((bot,i) => <a key={bot.id} href="#how" onClick={() => choose(i)} className={`field-bot ${bot.id}`} aria-label={`Try the ${bot.name} bot`}>
          <span>{bot.job}</span><Doodle bot={bot.id} working/>
        </a>)}
      </div>
    </div>
    <ProductTour />
    <Day index={index} choose={choose} />
    <section className="home-section routine">
      <div className="routine-art" aria-hidden>
        <Doodle bot="mango" working />
        <div className="routine-page">
          <strong>Morning brief</strong>
          <span>Weekdays at 8 am</span>
          <div>{["M", "T", "W", "T", "F", "S", "S"].map((day, i) => <span key={i}>{day}</span>)}</div>
        </div>
      </div>
      <div><h2>And tomorrow?</h2>
        <p>Tell your inbox bot, “Do this every weekday at eight.” Your morning brief will be waiting in chat, even if you sleep in.</p>
        <p>Going on holiday? Tap the bot’s name to pause the schedule.</p>
      </div>
    </section>
  </>;
}

const trip = [
  ["Give it a brief.", "Tell your bot the kind of trip you like, your budget and what to skip. It can search the web and compare routes in one chat.", "Find a quiet place I can reach by train."],
  ["Let it keep looking.", "Ask for a regular check on a booking page. Bindu can keep looking after you close the tab and leave an update in your chat.", "Check for a window seat every morning."],
  ["Step in for the last bit.", "Open the bot’s browser to see the options. Take over to sign in, then hand it back to finish the search.", "I’m signed in. Show me the morning trains."],
];

function Postcard() {
  const [sent, setSent] = useState(false);
  return <>
    <div className="post-sky">
      <Navigation design="postcard"/>
      <section className="home-section post-intro">
        <div>
          <h1>Where to <Underline>next?</Underline></h1>
          <p>Meet Bindu, a home for personal AI bots. Give one a trip to plan, an inbox to sort or a page to watch. Come back to the answers.</p>
          <div className="home-actions"><Start/><a className="how-link" href="#how">Follow the trip <ArrowDown size={17}/></a></div>
        </div>
        <div className="post-example">
          <svg className="post-stars" viewBox="0 0 140 104" fill="none" strokeWidth="2.5" aria-hidden>
            <path fill="var(--butter)" d="M22 38l5 16 17 6-17 5-4 17-6-16L2 60l15-6Z"/>
            <path d="M67 75L48 53m33 16-6-25m17 16 3-10M42 8l1 15m-7-8 14-2"/>
          </svg>
          <button className="post-stamp" onClick={() => setSent(!sent)} aria-label="Stamp the postcard" aria-pressed={sent}>
            <Stamp/>{sent && <span>Bon voyage!</span>}
          </button>
          <Exchange index={2}/>
          <Plane />
        </div>
      </section>
    </div>
    <ProductTour />
    <section className="home-section trip" id="how">
      <h2>From a daydream to a day trip</h2>
      {trip.map(([heading,copy,message],i) => <article key={heading}>
        <div><h3>{heading}</h3><p>{copy}</p></div>
        <div className="trip-scene"><Doodle bot="summit" working={i !== 1}/><p>{message}</p></div>
      </article>)}
    </section>
  </>;
}

function RollCall() {
  const [selected, pick] = useState(1);
  const [wink, setWink] = useState(false);
  const bot = bots[selected];
  return <>
    <div className="roll-poster">
      <Navigation design="roll-call"/>
      <svg className="roll-scribbles" aria-hidden viewBox="0 0 900 244" strokeWidth="4" fill="none">
        <path d="M175 74l-44-38m65 27-13-41m-33 78-32-5" />
        <path className="roll-arrow" d="M742 163q36-56 56-34c25 33-57 58-44 15s92-48 111-11M841 140l29-4-4-29" />
        <path d="M49 139l12 27 29 5-28 11-2 31-15-26-31 1 23-20Z" fill="var(--color-page)"/>
        <path d="M746 15l7 20 21 9-20 7-7 22-8-22-20-5 20-9Z" fill="var(--poppy)"/>
      </svg>
      <h1>Give a bot<br/>a <Underline>day job.</Underline></h1>
      <p>Pick a personal AI bot to see it at work.</p>
      <div className="lineup" role="group" aria-label="Pick a bot">
        {bots.map((item,i) => <button key={item.id} aria-pressed={selected===i} className={wink && selected === i ? "winking" : undefined} onClick={() => { setWink(i === selected && !wink); pick(i); }}>
          <Doodle bot={item.id} working/>
          <span>{selected === i && <Check size={16}/>}{item.name}</span>
        </button>)}
      </div>
      <a href="#how" className="home-start">Try {bot.name} <ArrowDown size={19}/></a>
    </div>
    <ProductTour />
    <section className="home-section roll-job" id="how">
      <div><h2>{bot.heading}</h2><p>{bot.description}</p><Start /></div>
      <Exchange key={selected} index={selected}/>
    </section>
    <div className="roll-band">
      <Doodle bot={bots[(selected+1)%bots.length].id} working/>
      <div><h2>Close the tab. Go outside.</h2><p>Ask for a weekly roundup or a daily check on a page. Your bot can check in while you’re out. You’ll find the update in chat when you get back.</p></div>
    </div>
  </>;
}

function Questions() {
  return <section className="home-section questions" id="faq">
    <h2>Curious about Bindu?</h2>
    <div>{questions.map(([q,a]) => <details key={q}>
      <summary>{q}<Plus aria-hidden size={21}/></summary>
      <p>{a}</p>
    </details>)}</div>
  </section>;
}

function Close({design}: {design: Design}) {
  return <footer className="home-close">
    {design === "postcard" ? <><Plane/><p>Safe travels,<br/>Bindu</p><Start/></> :
      design === "roll-call" ? <><Brand/><Start label="Make your first bot"/></> :
      <><span className="sun-face"/><p>What’s on your list?</p><Start label="Get started"/></>}
    <a href="#top">Back to top ↑</a>
  </footer>;
}

/** Show the comparison control only on explicit preview URLs. */
export function HomePage({design, preview}: {design: Design; preview?: boolean}) {
  return <main className={`bindu-home ${design}`} id="top">
    <PencilDefs/>
    {design === "meadow" ? <Meadow/> : design === "postcard" ? <Postcard/> : <RollCall/>}
    <Cinema/>
    <PromptBook/>
    <Questions/><Close design={design}/>
    {preview && <nav className="designs" aria-label="Landing page previews">
      {Object.entries(designs).map(([value, label]) =>
        <a key={value} href={`/?design=${value}`} aria-current={design === value ? "page" : undefined}>{label}</a>)}
    </nav>}
  </main>;
}
