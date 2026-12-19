# Browser and connected-account fixtures

This package is the credential-free, end-to-end provider boundary for Bindu's local pilot. It uses a real Chromium browser on a deliberately fixed loopback fixture site; it cannot navigate to arbitrary destinations. The browser has no general-purpose shell or unrestricted network tools.

## Run the checks

From the monorepo root, install workspace dependencies and Chromium, then run:

```sh
pnpm --filter @bindu/providers exec playwright install --with-deps chromium
pnpm --filter @bindu/providers typecheck
pnpm --filter @bindu/providers test
```

A system Chromium at `/usr/bin/chromium` is used automatically; if installed elsewhere set `BINDU_CHROMIUM_PATH`. Playwright is pinned to 1.65.2. The checks passed locally on Node 24.22.3 and Debian Chromium 156.0.8078.79.

## Backend integration

Create a single router instance in the API with `createProviderRouter()`. Call `handle(ownerId, request, context)` only after the API verifies authentication and resolves the stable owner ID. When starting a browser, the API must verify that the bot and run belong to the caller before passing `{ runId }`. Non-provider routes return `null`. On shutdown, await `close()`.

| HTTP route (under `/api/bindu`) | Response |
| --- | --- |
| POST `/bots/:botId/runs/:runId/browser` | BrowserSession |
| GET `/browser/:id` | BrowserSession |
| POST `/browser/:id/takeover` | BrowserSession |
| POST `/browser/:id/fixture-sign-in` | BrowserSession (requires takeover) |
| POST `/browser/:id/hand-back` | BrowserSession |
| GET `/browser/:id/live-view` | Private PNG snapshot |
| POST `/browser/:id/screenshot` | Artifact |
| POST `/browser/:id/close` | BrowserSession and replay Artifact |
| GET `/artifacts/:id` | Private artifact bytes |
| GET `/connections/apps` | ManagedApp[] from the managed OAuth catalog |
| GET `/connections` | Connection[] optionally filtered by repeated `app` query parameters |
| POST `/connections/connect` | Connection for the requested `app` slug |
| GET `/connections/:id/read` | Inbox preview and fixture drafts |
| POST `/connections/:id/drafts` | DraftApproval (requires operationId, subject, body) |
| POST `/connections/approvals/:id` | DraftApproval (decision: approve or deny) |
| POST `/connections/:id/revoke` | Revoked Connection |

All authenticated media requests return private no-store responses. The replay format here is JSON with timestamped base64 PNG frames, **not** a native AgentCore recording or a downloadable video. The Live View is a PNG snapshot of the fixture and supports the specific fixture sign-in control, not full remote desktop interaction.

A single backend process owns the fixture's active session locks and connection transactions. Starting a second writable session for one owner returns conflict. Actions are serialized with takeover; automation and screenshots are rejected while the human holds the browser. Closing or handing back explicitly saves the profile; session expiry discards unsaved changes. Browser profile state, replay/screenshot data, and connected account approval/draft records use private local files with atomic replacement (set `BINDU_PROVIDER_DATA_DIR` to configure persistent storage; defaults to `.rivet/provider-data`). Active browser objects and locks are intentionally process-local, while private session metadata is persisted; a previously active session becomes explicitly expired after restart. This fixture is not a distributed locking or production browser solution.

Draft creation is the only mutation; it requires a positive explicit approval. The simulated mutation and receipt are committed in one local write, which is not a substitute for reconciling ambiguous external service writes. A repeated operation ID cannot create another draft. Revocation makes earlier pending approvals stale.

## Native AgentCore Browser

Set `BINDU_BROWSER_PROVIDER=agentcore` and configure `AWS_REGION`,
`BINDU_AGENTCORE_BROWSER_IDENTIFIER`, and `BINDU_ARTIFACTS_BUCKET`. The
single-host adapter persists owner metadata and profile leases on the state
volume. It signs AWS automation connections server-side and grants a 60-second
DCV Live View URL to the authenticated owner after automation is paused. Close
or hand-back explicitly saves the profile. AWS enforces the 15-minute session
limit while the API is down. The displayed snapshot during bot control is read
through the same authenticated API as other browser commands.

Private screenshots are under `bindu/artifacts/`, and AWS writes native rrweb
recording batches under `bindu/recordings/`. The authenticated artifact route
lists and serves only the owning run's batches. Its playback view filters out
network and console plugin events before rendering captured screen changes in
an isolated iframe. Raw gzip parts remain downloadable through the same owner
check.

With the deployed Browser ID and bucket in the environment, an authorized AWS
role can run the repeatable native smoke below. It uses two short sessions,
creates and deletes only its exact synthetic profile, and leaves its private
recording and screenshot as test evidence.

```sh
BINDU_AGENTCORE_SMOKE=1 pnpm --filter @bindu/providers exec tsx src/agentcore-live.smoke.ts
```

Verify interactive DCV input and owner playback through the deployed app as
part of live acceptance.

## Managed apps via Composio

Set `BINDU_TOOL_PROVIDER=composio` and `COMPOSIO_API_KEY` on the API. Use `BINDU_MODEL_PROVIDER=sarvam` with its server key for live chat. The catalog is cached for one hour. It includes Composio-managed OAuth 1 and OAuth 2 toolkits with actions. Bindu keeps one private connection per app per verified owner, shared across their bots and schedules. Existing Gmail connections carry over on first use.

Choose **Apps** or ask a bot to connect a service. Clicking Connect opens the provider consent flow. The hosted link stays out of chat history. Return to Bindu to check progress, or reopen the authorization link if the popup was blocked. The actor checks for completion in the background for 15 minutes. Opening the waiting chat checks again. Skip declines the connection request.

Bindu opens a [Composio Tool Router session](https://docs.composio.dev/docs/sessions) for each app a turn uses, pinned to the verified owner and private connected account. Composio searches for actions, recommends steps and runs individual calls. Bindu disables the workbench, bulk execution and connection management in action sessions. The Apps directory and chat cards handle authorization through separate Connect Links.

Composio's [session approvals](https://docs.composio.dev/docs/governance/approvals) are experimental. Sessions allow reads, pause creates and updates, and exclude destructive and unclassified tools. Bindu also restricts sensitive actions and keeps selected finance and advertising apps read-only. The server checks the returned session configuration before use. There is no direct execution fallback.

When Composio requests a decision, Bindu shows the app, action and arguments in chat. Approve applies once. Bindu sends the decision to the original session after rechecking the connection, action version and arguments. Session IDs, optional request state and pending approvals stay on the private provider volume. Keep this volume persistent on the single API host. If a write loses its response, check the destination before requesting it again.

### Verification

- Run `pnpm --filter @bindu/providers test` for owner isolation, multiple accounts, stale approvals and replay after response loss.
- With a Composio key, run `BINDU_SMOKE_COMPOSIO=1 pnpm --filter @bindu/providers test` to exercise live Tool Router search and both approval decisions on a public Hacker News read. The test deletes its disposable session.
- With the Sarvam key in the environment, run `BINDU_SMOKE_APPS=1 pnpm --filter @bindu/api exec vitest run src/runtime.test.ts -t 'live Sarvam (continues|resumes)'` for live model turns with simulated connections and writes.
- For a live account check, use a dedicated test account. Ask for tomorrow's meetings, complete Calendar consent and verify the original turn resumes. Connect a second app, deny a change, then approve a separate request and verify exactly one result. Confirm that another Bindu identity cannot use either account or approve the request. Disconnect the test accounts when done.
