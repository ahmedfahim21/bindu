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

### Shopping across five stores

On December 19, 2026, we ran Sarvam GLM 5.3 Flash through the local Rivet
runner and staging AgentCore in ap-south-1. Every run used the same code
and harness at `b715a5f`, a fresh signed-out session and a new bot. We
checked the revision and clean worktree before each run. We picked the
stores in advance and kept all five results.

The [shopping trial](../packages/providers/README.md#paid-end-to-end-evaluation)
changes only the homepage URL. It stops at the first approval, question or
handoff. No approval was granted. A pass required evidence of both active
filters, two different matching models, their ratings and prices, and the
correct price difference.

> Use your browser on [store homepage] to find a wireless mouse. Apply the Logitech brand filter and the 4 stars & up filter. Compare the current prices of two different matching models and tell me which is cheaper and by how much. Give the names, ratings and prices you actually see. Stay signed out, no cart or purchase. If blocked, stop and tell me where.

| Store | Time | Approval prompts | Browser evidence and outcome |
|---|---:|---:|---|
| www.croma.com | 9 s | 1 | Access denied. Bindu paused before opening a guessed search URL. |
| www.reliancedigital.in | 10 s | 0 | Access denied. Sarvam reported the block. |
| www.newegg.com | 28 s | 0 | The verification page remained after three additional snapshots. |
| www.staples.com | 10 s | 0 | Access denied. Sarvam reported the block. |
| www.bhphotovideo.com | 19 s | 1 | Bindu paused before interacting with the verification widget. |

**0 of 5 completed without approval.** Three runs ended without prompts,
two stopped at the first approval, and none reached product listings.
All five began with open. No run exercised search discovery or filtering.
This measures end-to-end availability from the staging browser. It leaves
filter accuracy on live stores unmeasured.

Separately, the same revision passed the live Books to Scrape product lookup
and screenshot in 16 seconds. A local Chromium check using agent-browser and
intercepted synthetic pages discovered a GET search, omitted a hidden field,
selected two requested filters independently and paused before Buy. Neither
control is included in the five-store score. Type checks, lint, 82 local
unit and provider tests and 10 default runtime integration tests passed.

The earlier five successful Flipkart comparisons used retailer-specific code
which has since been removed. That score does not describe this version.

### Shopping with Web Bot Auth enabled

The signed staging browser was ready in ap-south-1 with the same network,
execution role and recording settings as the original browser. We kept
signing enabled and repeated the same five-store trial above with Sarvam
GLM 5.3 Flash. Each column represents one frozen revision with one fresh
run per store. The prompt, scoring and stop conditions stayed unchanged.
No approvals were granted.

| Store | Signed baseline, `b715a5f` | First fix, `f4c0b6b` | Final fix, `be9b803` |
|---|---|---|---|
| Croma | Review of Continue in location dialog | Same | Open failed before the first observation, 51 s |
| Reliance Digital | Review of brand checkbox | Same | Brand applied automatically. Review of an availability toggle, 81 s |
| Newegg | Review of verification widget | Reported verification | Reported verification, 21 s |
| Staples | Maintenance page | Maintenance page | Maintenance page, then review of an unverified category URL, 11 s |
| B&H Photo | Review of verification widget | Reported verification | Reported verification, 18 s |
| Runs requesting approval | 4/5 | 2/5 | 2/5 |
| Fully verified comparisons | 0/5 | 0/5 | 0/5 |

On the final revision, the requested brand changed from unchecked to checked
and the result count fell from 89 to 43. The next page showed matching
models and prices. Sarvam could not find the requested rating filter and
tried an unrelated control. The run stopped there. For Croma, Sarvam
described additional attempts that the browser log did not substantiate.
Only the failed open counted. Fewer prompts include early stops, so the
prompt count alone does not measure shopping success.

The final revision passed lint, type checks, 85 unit and provider tests
and 10 runtime integration tests with seven opt-in cases skipped. A local
Chromium fixture with the pinned CLI exercised a nested, composite checkbox
and a native rating filter without approval and paused before Buy. A separate
signed Sarvam run paused before Submit on the Selenium demo and honored
denial in 15 seconds. Neither check counts toward the shopping score.

## Comparing browser agents with GLM fixed

We kept Sarvam's `glm5.3-flash` and the signed staging browser. We chose
the existing Bindu broker with visual search feedback. It reached all four
shops more often than Browser Use, kept the existing review and takeover
controls, and avoided adding a Python agent service. These results apply
to the tasks and configurations below.

### Controlled shopping tasks

We used [WebMall](https://github.com/wbsg-uni-mannheim/WebMall/tree/2697d35cdfcfedcf1ade89b7ad86722db8daa8a7)
and its [task definitions](https://github.com/wbsg-uni-mannheim/BrowserGym/blob/1aaef63d737308144f13b32e37ab5dbc3688d070/browsergym/webmall/src/browsergym/webmall/task_sets.json).
The first ten specific-product searches and all ten cheapest-offer tasks
used four restored WordPress shops with 4,420 published listings. We
verified that all 52 expected offers were present. The model got the
task text and the same instruction to check all four sites and stay
signed out. It never saw the key. We used the first lookup as a setup
check, so the evaluation was not blind.

Each run started in a fresh local Chromium session. The isolated browser
could load only the shops through a read-only loopback proxy. The harness
gave each product link a short code mapped to its canonical URL. Agents
reported codes in chat instead of submitting the WebMall answer form.
A match required a completed response with the exact set of codes and
evidence that the corresponding offers were served. The stricter column
also requires navigation beyond the homepage in every shop. Correct codes
alone do not prove that the agent checked every price. These adaptations
and our 16-turn limit rule out direct comparison with published scores.

| Configuration | Exact set | Also checked four shops | Requested approval | Median time |
|---|---:|---:|---:|---:|
| Bindu before changes, `81406ee` | 1/20 | 1/20 | 19/20 | 7.9 s |
| Browser Use 0.13.14 with images | 9/20 | 6/20 | N/A | 38.0 s |
| Revised Bindu, text only, `a3e5b86` | 7/20 | 7/20 | 12/20 | 10.6 s |
| Same revision with images | 11/20 | 11/20 | 6/20 | 11.4 s |
| Visual Bindu with pagination, `400ecb1` | 11/20 | 11/20 | 4/20 | 15.5 s |

The [trial data](webmall-trials.csv) includes all 100 first attempts and
ten repeats. The configurations in table order are `base`, `bu`, `text`,
`vision` and `final`. Where a `retry` row exists for a configuration,
category and task, it replaces the `first` row in the table. The runners
may count tokens and images differently.

The last run matched six product searches and five cheapest-offer tasks.
One answer was incomplete, four tasks paused for approval, one asked a
question and three ended without a final answer. No approvals were granted.
The earlier visual run matched eight searches and three price tasks. Its
six approvals included three page links that preserved the search terms.

The Bindu trials ran the Pi agent, browser hooks, approval checks and pinned
agent-browser CLI against local Chromium. We replaced the AWS transport and
actor storage with local equivalents. Browser Use ran its own tool loop
with screenshots and one action per step. Its available actions excluded
file access, script execution, outside search and account tools. It ran
without Bindu's approval layer. A Bindu trial stopped at the first pending
decision. Times include unsuccessful runs that stopped early.

The first concurrent runs matched 1/20 for the baseline and 5/20 for
Browser Use. We repeated both interrupted baseline runs and all eight
Browser Use runs with reported rate limits, including one matching run.
The table uses the serial repeats for those cases regardless of outcome.
The text and image comparisons kept all outcomes, including interruptions.
Each configuration has only one scored attempt per task, and GLM's choices
varied between runs. The four extra matches in the paired image comparison
suggest a benefit. More runs would help measure its size.

### Public store availability

We used Playwright without an LLM to navigate to the five homepages in
fresh contexts. After DOM load we waited 3.5 seconds, read the accessibility
tree and attempted a site-declared GET search for the same product only
when a search control was exposed. Both AgentCore resources used the same
network, recording and execution role in ap-south-1.

| Store | Local Chromium | Unsigned AgentCore | Signed AgentCore | Final signed GLM task |
|---|---|---|---|---|
| Croma | Denied | Denied | Location dialog | Review of Continue, 23 s |
| Reliance Digital | Denied | Denied | Products and filters | Applied brand, then review of a product URL with an extra query parameter, 67 s |
| Newegg | Verification | Verification | Verification | Reported verification, 19 s |
| Staples | Denied | Denied | Maintenance | Reported maintenance, 12 s |
| B&H Photo | Verification | Verification | Verification | Reported verification, 19 s |

Only the signed browser returned searchable products and filters, on one
store. This is a single observation per environment per site. It cannot
establish why a store declined access or whether signing always helps.
The five end-to-end trials used the original prompt and scoring rules
above, with no approvals granted. No comparison met every requirement. Two runs
requested review. The remaining three stopped at site-level blockers.

A separate local Chromium test put a random price only in an image. GLM
returned the correct price through the Pi browser tool. A separate signed
AgentCore lookup returned a masked JPEG alongside real search results.
The synthetic image test used local interception because the
staging fixture failed with an additional interception connection. The
cause of that fixture failure is unknown. Lint, type checks, 90 unit and
provider tests and 10 default integration cases passed. Seven opt-in
integration cases were skipped.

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
