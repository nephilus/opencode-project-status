# Board composer prompt send fix report

Run ID: `20261221-board-composer-send`
Date: 2026-12-21
Repo: `nephilus/opencode-project-status`
Branch: `fix/board-composer-prompt` (base `origin/main` `3b52300`)

## Goal and finish condition

Fix the live `<leader>v` compose send: the owner entered prompt text in the
compose dialog and hit submit, and the active session received nothing.
Smallest change: send the composed text to the active session as a real user
turn through `context.client.session.prompt({ sessionID, text, delivery:
"queue" })` instead of the one-shot `session.generate` side-question API.

## Root cause

In the installed OpenCode `v2.5.1` binary (`/usr/lib/opencode/opencode`),
`session.generate` is wired to `POST /api/session/:sessionID/generate`, the
one-shot side-question endpoint that resolves to `{ text }` and does not add a
user message to the session conversation. The built-in `/btw` plugin uses it
and renders the returned text in its own dialog, so the live compose prompt was
generated invisibly and the session never received a turn.

The normal TUI send path is `client.session.prompt`, backed by
`POST /api/session/:sessionID/prompt` ("Send a user message and start the agent
unless resume is false. Returns once the message is queued"). The binary's
`Session.Inbox.Delivery` schema accepts `"steer" | "queue"` and documents:
"steer delivers before the agent's next model call, even mid-work. queue waits
until the agent finishes its current work, then delivers one queued item at a
time. Sending defaults to steer." The plugin passes `delivery: "queue"` so a
submission mid-turn is admitted and delivered when the current work finishes;
omitting `delivery` would also be accepted but defaults to `steer`.

## Failing-then-passing reproduction

Before the fix, the updated fake-host tests failed against the old
`compose.js` (`node --test test/opencode-tui-plugin.test.js`):

```text
✖ TUI compose sends through session.prompt and never calls the one-shot session.generate API
  AssertionError: Expected values to be strictly deep-equal:
  + actual - expected
  + []
  - [
  -   {
  -     delivery: 'queue',
  -     sessionID: 'ses-regression',
  -     text: 'alpha: waiting\nStatus: pending\nalpha detail\n\nkeep the session live'
  -   }
  - ]
```

After the fix the same suite passed: `16` tests, `16` passed, `0` failed.

## What changed

- `opencode/tui/compose.js`
  - Replaced `context.client.session.generate({ sessionID, prompt })` with
    `context.client.session.prompt({ sessionID, text: prompt, delivery:
    "queue" })`, with a comment citing the `Session.Inbox.Delivery` enum and
    the queue default/behavior.
  - Missing `session.prompt` shows the error toast "The session prompt API is
    unavailable." and returns reason `no-prompt-api`; no fallback to
    `session.generate`, and the board is unchanged.
  - A `session.prompt` rejection shows an error toast and returns
    `prompt-api-error` with the board unchanged.
  - Success path unchanged: `metadata.lastDispatch = { at, sessionID }` via
    `writeBoard`, preserving every other row field and metadata key, plus the
    success toast.
- `test/opencode-tui-plugin.test.js`
  - Fake TUI host now stubs `client.session.prompt` and asserts the exact
    `{ sessionID, text: buildComposePrompt(row, input), delivery: "queue" }`
    payload; keeps a `session.generate` spy that must receive zero calls.
  - Added tests for `session.prompt` rejection (error toast, board unchanged),
    missing `session.prompt` (error toast, no send, no `generate` fallback),
    and an explicit no-`session.generate` regression test.
  - Existing cancel, empty input, unmatched select value, no-dialog,
    non-session, arg, and prompt-fallback tests updated to assert
    `session.prompt` and zero `session.generate` calls.
- `.agents/skills/verify-opencode-project-status/scripts/opencode-tui-drive.mjs`
  and `scripts/checks.mjs`
  - Drive fake host captures `session.prompt` while keeping a
    `session.generate` spy; asserts `{ sessionID, text, delivery: "queue" }`,
    logs `COMPOSE_SEND_API method=session.prompt delivery=queue generateCalls=0`,
    and covers `session.prompt` rejection, missing `session.prompt`, and
    no-fallback/no-send paths.
  - Checks assert the new payload/delivery and `session.generate` staying
    uncalled, plus the new `opencode-tui.compose.nopromptapi.error` assertion.
- `README.md`,
  `.agents/skills/verify-opencode-project-status/{SKILL.md,features/README.md,features/opencode-project-status-tui.md}`,
  and `scripts/verify.sh`
  - Document `session.prompt({ sessionID, text, delivery: "queue" })` as a real
    user turn, the delivery enum/default, the missing-prompt error, and no
    `session.generate` fallback.
  - NOT VERIFIED notes live compose send is verified by the owner after
    reinstall; the repo still verifies it through the fake TUI host only.

## Verification results

### Unit tests

Command: `npm test`

Result: `47` tests, `47` passed, `0` failed (`verify/unit-tests.log`).

### Project-local verification skill

Command:

```sh
VERIFY_RUN_ID=20261221-board-composer-send \
  bash .agents/skills/verify-opencode-project-status/scripts/verify.sh all
```

Result: exit `0`, `ASSERTIONS: 125 passed, 0 failed` (`doctor 32`, `opencode
59`, `opencode-tui 29`, `visual 4`, unit-test step 1). Scratch
`/tmp/verify-opencode-project-status-20261221-board-composer-send` was removed
by cleanup.

Key assertions:

- `opencode-tui.compose.select.dispatch` — `session.prompt` payload with exact
  composed text and `delivery: "queue"`, `generateCalls` empty, board
  `metadata.lastDispatch` updated while other fields are preserved.
- `opencode-tui.compose.arg.dispatch` — `session.prompt` payload and zero
  `session.generate` calls.
- `opencode-tui.compose.error.unchanged` — `session.prompt` rejection shows an
  error toast, no `generate` fallback, board unchanged.
- `opencode-tui.compose.nopromptapi.error` — missing `session.prompt` shows
  "The session prompt API is unavailable." error toast, no send, no `generate`
  fallback, board unchanged.
- `opencode-tui.compose.cancel.empty`,
  `opencode-tui.compose.unmatched.warning`,
  `opencode-tui.compose.nodialog.error`,
  `opencode-tui.compose.nosession`,
  `opencode-tui.compose.prompt.fallback` — no send or fallback on those paths.

Drive log (`verify/opencode-tui-drive.log`) shows the prompt send:

```text
COMPOSE_SEND_API method=session.prompt delivery=queue generateCalls=0
COMPOSE_SELECT_JSON={... "sessionPromptCalls":[{"sessionID":"verify-session-compose","text":"compose-beta: active work\nStatus: active\nbeta detail\n\nfinish the beta port","delivery":"queue"}],"generateCalls":[] ...}
COMPOSE_NOPROMPTAPI_JSON={"result":{"ok":false,"reason":"no-prompt-api"},"sessionPromptCalls":[],"generateCalls":[],"toasts":[{"title":"Compose failed","message":"The session prompt API is unavailable.","variant":"error"}],...}
```

### Visual proof

- `visual-proof/verify-drive.png` — terminal-style render of the real
  fake-host verification output (`1,399,494` bytes, PNG magic
  `89504e470d0a1a0a`).
- `visual-proof/index.md` — capture command, timestamp, source, limits.

### Repo gates

- `node enforce/evidence-check.mjs commits --repo . --range origin/main..HEAD --strict`
- `bash /home/donomarchym/.agents/skills/chief-dispatch/scripts/check-repo-ready.sh . --ship`

## NOT VERIFIED

- Live OpenCode TUI runtime compose send: the prompt send is verified through
  the fake OpenCode V2 TUI host in temp HOME/XDG only, using a
  `client.session.prompt` capture stub. Live send will be verified by the owner
  after reinstall; no live OpenCode/TUI process was started and no real
  provider was called.
- Live OpenCode TUI runtime rendering of the compose dialog and live
  `dialog.select`/`dialog.prompt`: fake-host only.
- Live host install/apply in `~/.config/opencode`: not touched; owner/Chief
  reinstall step.
- Isolated real OpenCode runtime still fails in this sandbox at localhost bind
  denial (`ServeError (cause: Error: permission denied 127.0.0.1:0)`, stderr
  `Standalone server exited before reporting readiness`) recorded under
  `verify/opencode-real-runtime-server.log`; live server runtime loading
  remains NOT VERIFIED.
- Independent verification: pending fresh verifier; no `verifier-report.md`
  written by the builder.

## Scope and safety

- Only files in this repository on branch `fix/board-composer-prompt` were
  edited.
- No writes to `~/.config/opencode`, `~/.agents`, `~/.moshi`, or
  `~/.local/state`; verification used temp HOME/XDG/scratch directories only.
- No secrets in code or tests; no network or real provider call.
