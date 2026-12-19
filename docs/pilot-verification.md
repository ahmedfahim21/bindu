# Pilot verification and release gates

This record distinguishes the verified local implementation from the remaining
live-provider and public-deployment work in [PLAN.md](../PLAN.md).

| Plan item | Observed result |
|---|---|
| 1.1 Shared contracts and local web build | Pinned Node/pnpm workspace, typed contracts, credential-free Next production build, native API and CI workflow. |
| 1.2 Harness and scheduler | Pi Durable 1.7.0 and RivetKit 3.1.1 selected; live Sarvam tool turn, Actor-backed recovery after SIGKILL, per-bot conversational context and native unattended recurrence verified. See [runtime evidence](runtime-gate.md). |
| 1.3 Local Chromium | Actual fixture-site sign-in, exclusive profile access, takeover/hand-back, saved profile, screenshot and replay verified. |
| 1.4 AgentCore gate | Staging verified with a synthetic profile, authenticated CDP, control transitions, private screenshots and S3 recording batches. Manual sign-in and interactive playback in the deployed app remain open. |
| 2.1 Web and durable runs | Bot creation/settings with Companion’s animated avatar presets and persisted color/shape/material selection, persisted transcript, streamed events, reconnect, cancellation and ownership checks implemented. A 124-second fixture turn completed with no client or SSE subscriber after the initial acknowledgment, then replayed ordered events on reconnect. Terminal entry point retired after browser tests passed. |
| 2.2 Scheduled runs | Native cron, timezone validation, natural-language schedule requests, friendly recurrence summaries and enable toggle implemented; unattended delivery and duplicate occurrence prevention verified. Actor cold-sleep latency has not been measured. |
| 2.3 Connections and approvals | Private fixture account state and approval-gated, deduplicated draft operations tested; connected-account panel and approval UI tested. Native Composio account connection and bot tool integration remain open. |
| 2.4 Browser product | Local browser controls, full-screen viewer launched below schedules, bottom takeover/hand-back controls, saved profile, owner-only artifacts and stale-session handling tested. See the [browser evaluation](#browser-evaluation) for native provider coverage. |
| 2.5 Deployable stack | Compose/Caddy, pinned images, environment validation, CI and private AWS CloudFormation templates prepared. Local stack checks and IaC lint are credential-free; production storage recovery is not verified. |
| 3.1–3.3 Public release | **Not run.** No AWS resources, DNS changes or production OAuth configuration created. |

## Browser evaluation

On December 19, 2026, a local Rivet runner used Sarvam GLM 5.3 Flash and
agent-browser 0.45.1 with staging AgentCore in ap-south-1. The
[opt-in evaluation](../packages/providers/README.md#paid-end-to-end-evaluation)
passed five cases. Times include session creation, automatic decisions and
profile save, with no human wait time. Pagination timing is from a separate
repeat after tightening the browser policy.

| Task | Observed result | Time |
|---|---|---|
| Read Books to Scrape | Correct first title and price, private screenshot | 17 s |
| Navigate Quotes to Scrape | Followed Next without approval and found the correct first quote on page two | 19 s |
| Fill Selenium demo | Approved text verified against the field, no submit | 20 s |
| Deny Selenium submission | Submit triggered approval, denial recorded and acknowledged | 13 s |
| Return control | Screenshot blocked during takeover, owner hand-back resumed the same run | 17 s |

Earlier runs exposed late replay publication and stale AWS profile creation
tokens after cleanup. The final runs included fixes for both. One earlier
lookup took 91 seconds during a slow session start. These short tasks
exercise explicit browser requests. They do not measure autonomous tool
selection or reliability on arbitrary signed-in sites.

The independent AgentCore smoke restored a synthetic cookie in a second
session, checked ownership and verified native recording data. Local
regression checks passed for types, lint, the production build, unit tests,
nine default runtime integration cases and all 31 Playwright cases.

### Shopping on Flipkart

The same Sarvam and AgentCore setup ran this prompt in fresh, signed-out
browser sessions with a new bot and local store each time.

> Use your browser on https://www.flipkart.com/ to find a wireless mouse. Apply the Logitech brand filter and the 4 stars & up filter. Compare the current prices of two different matching models and tell me which is cheaper and by how much. Give the names, ratings and prices you actually see. Stay signed out, no cart or purchase. If blocked, stop and tell me where.

A pass required both active filter labels and two distinct models with
matching ratings, prices and correct subtraction in the browser observations.
We counted actual approval cards and excluded decision wait time. We stopped
at a request for handoff or clarification. No accounts, carts or orders were
changed. The comparison uses live listings, so prices and availability can vary.

Before the changes, one of five runs fully passed. A second returned a
useful comparison with only the brand filter active. The five runs needed
2, 1, 1, 5 and 3 approvals respectively. Two stopped at the sign-in popup.

The first two development trials surfaced a difference between searching
with both filters and selecting checkboxes afterward. Only the first passed.
After supporting those checkboxes, five of five passed in 44, 16, 17, 16
and 17 seconds. One asked to open the Mouse category after the listings
failed to load. After the category check was added, a separate 27-second
trial explicitly followed that link and retained both filters without
approval. A separate live Selenium submission still paused for approval
and was denied.

The final five sessions used a single filtered search each. None required
an approval, clarification or takeover. The search opens a real results page
with the query and filters together. This measures a supported retailer
route and does not establish success on unfamiliar stores or signed-in tasks.

| Run | Baseline approvals | Final approvals | Final comparison | Final time |
|---|---:|---:|---|---:|
| 1 | 2 | 0 | B175 ₹505 vs M196 ₹645, ₹140 less | 16 s |
| 2 | 1 | 0 | B175 ₹505 vs M196 ₹645, ₹140 less | 21 s |
| 3 | 1 | 0 | B175 ₹505 vs M196 ₹645, ₹140 less | 16 s |
| 4 | 5 | 0 | B175 ₹505 vs M171 ₹595, ₹90 less | 18 s |
| 5 | 3 | 0 | B175 ₹505 vs M196 ₹645, ₹140 less | 17 s |

## Workspace checks

The integrated local suite passed:

- Frozen pnpm install, web lint, all workspace typechecks and production Next build.
- 39 credential-free unit/provider tests: 17 prototype regression tests,
  5 web transport/auth tests, 3 real Chromium/connected-provider tests,
  10 API state/auth/model-projection/language tests, and 4 environment tests.
- Native integration tests passed for an actual unattended cron occurrence,
  event replay, user isolation, and a separate opt-in 124-second unattended
  run (observed after 128 seconds without application activity). The live
  model check is explicitly opt-in.
- 4 Playwright tests against the production web build and native fixture API,
  including streaming disconnect/reconnect, schedule toggle, approval denial,
  browser takeover and artifacts, account switching and sign-out, plus avatar creation/edit, persistence across reload, pointer-driven frame changes for all three materials, and a separate randomized-gaze activity indicator under the latest turn.
- Native avatar API integration verifies preset validation, cross-user denial,
  and preservation of instructions on avatar-only updates. Legacy avatars default to flat; materials use open-bot-avatar 0.5.2 with the library’s WebGL2 canvas renderer (flat fallback where unavailable).
- 3 deployment secret-preparation tests, CloudFormation lint in ap-south-1,
  Compose configuration validation, and Caddy route validation.
- A clean Pi-integrated container build and full Caddy/Compose smoke passed
  with exit 0: authenticated streaming, final-cursor replay, native runner
  restart, actual Chromium takeover/login/screenshot and cross-owner denial.
  The managed Cloud environment needed ephemeral build-time proxy CA mounts;
  those were not committed or included in the built images.

The separate live model acceptance passed with all five native integration
cases enabled. A follow-up live Sarvam test verified that plain English alone
creates the requested recurring schedule, without mentioning tools or cron. The repeatable Actor recovery smoke passed with exit 0 and
preserved the submission ID; details are in the runtime gate record.

## Inputs for the next release gate

- A pre-created Supabase development test user, including the password for
  automated real sign-in, and a reachable Supabase endpoint.
- For live acceptance, an interactive owner sign-in and replay check on the deployed browser.
- A dedicated Composio connected-app test account.
- After local and native gates pass, production OAuth settings, AWS storage
  restore acceptance, and DNS/TLS access for the public deployment.

The [deployment runbook](../deploy/README.md) gives provisioning, validation and
cleanup steps. Fixture identity and provider modes must not be used on a public
origin.
