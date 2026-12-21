# Board composer prompt suggestions report

Run ID: `20261221-board-composer-suggest`
Date: 2026-12-21
Repo: `nephilus/opencode-project-status`
Branch: `feat/board-composer-suggestions` (base `origin/main` `29fcbb8`)

## Goal and finish condition

Add prompt autosuggestions to the board compose dialog as a thin layer owned by
this repo that asks the session's current model for a continuation of the draft
and renders ghost text at the cursor cell, with Tab / Alt+Right / Esc accept and
dismiss keys that never submit the dialog or cancel it while a suggestion is
visible. Route B: own implementation in `opencode/tui/suggest.js`, using the
session model via `client.experimental.generate.text`, with no vendored copy of
`opencode-autosuggestions` and no new npm dependencies.

## What changed

- `opencode/tui/suggest.js` (new)
  - `buildSuggestionPrompt(row, draft)` sends row subject/status/description
    plus the draft and asks for a one-line continuation in the draft's language
    and tone.
  - `parseCompletion(draft, raw)` takes the first non-empty line, strips
    wrapping quotes/backticks, accepts a draft-prefixed suffix or a
    continuation-only reply with a joining space, and rejects empty, repeated
    draft, `NONE`, newline, or over-240-char suffixes.
  - `createSuggestionController(context, row, options)` starts right before the
    compose dialog prompt and stops in `finally`. It polls
    `renderer.currentFocusedEditor` every 80 ms, waits `autocompleteDelay`
    (default 600 ms, numeric `context.options.autocompleteDelay` honored) after
    draft changes, ignores whitespace-only and `< 3` character drafts, resolves
    `model` from `ui.model.current()` as `{ providerID, id: modelID, variant? }`
    (missing model skips silently), and calls
    `client.experimental.generate.text({ prompt, model }, { signal })` with a
    per-request `AbortController`. Keystrokes abort and reschedule; stale
    replies are dropped unless the draft still matches.
  - Lazily registers one `app` slot overlay and one modal keymap layer per
    host context (`mode: "modal"`, `priority: 10`), reused across composes. The
    overlay renders an absolute `box` + `text` (`height: 1`, `zIndex: 1000`,
    `wrapMode: "none"`, `fg: theme.text.muted`) at
    `x = editor.x + visualCursor.visualCol`,
    `y = editor.y + visualCursor.visualRow`, clipped to
    `editor.x + editor.width - x`, using `createElement`/`createComponent` from
    `opentui:runtime-module:%40opentui%2Fsolid` and
    `createSignal`/`Show` from `opentui:runtime-module:solid-js`, loaded by
    dynamic `import()` in a try/catch. Import failure leaves suggestions off
    and never throws out of compose. Node tests/drive inject
    `context.suggestionRuntime`.
  - Layer is enabled only while a compose dialog is open and a suggestion is
    visible: `tab` accepts all (`setText(draft + rest)`, `gotoBufferEnd`),
    `alt+right,alt+f,ctrl+right` accepts the next word plus trailing space and
    re-renders the remainder, `escape` dismisses and returns handled without
    closing the dialog; with no visible suggestion the layer is disabled so Esc
    still cancels the dialog. Enter is untouched.
  - `stop()` clears timers, aborts the in-flight request, hides the overlay, and
    disables the layer.
- `opencode/tui/compose.js`
  - Starts the suggestion controller immediately before the compose input
    `dialog.prompt` and stops it in `finally`; send/board behavior unchanged.
- `opencode/install-tui.mjs`
  - Installs `suggest.js` alongside the other TUI plugin files (copy unchanged);
    usage text updated.
- `test/opencode-tui-plugin.test.js`
  - Fake TUI host gains a dialog editor
    (`plainText`, `setText`, `gotoBufferEnd`, `getTextRange`, `x`, `y`,
    `width`, `visualCursor`, `isDestroyed`), `renderer.currentFocusedEditor`,
    `ui.model.current`, `client.experimental.generate.text`, and injected
    suggestion runtime; existing prompt/select/session.prompt stubs still work.
  - Added tests for parse rules; session-model request with row context/draft;
    ghost text/cursor position/theme token; Tab accept into the editor and
    compose send; Alt+Right word accept with remainder ghost; Esc dismiss
    keeping the dialog open; Esc with no suggestion cancelling as before; stale
    reply dropped after draft change; whitespace/short drafts and missing model
    skipping silently; generate error silent with compose continuing; dialog
    error stopping the controller; lazy one-time slot/layer registration reused.
- `test/opencode-tui-install.test.js`
  - Expects and verifies installed `suggest.js` content, uninstall, and absent
    reporting.
- `.agents/skills/verify-opencode-project-status/scripts/opencode-tui-drive.mjs`
  and `scripts/checks.mjs`, `scripts/verify.sh`
  - Drive fake host gains the same editor/overlay/model/generate stubs and a
    suggestion journey logging `COMPOSE_SUGGEST_REQUEST`,
    `COMPOSE_SUGGEST_GHOST`, `COMPOSE_SUGGEST_ACCEPT`, and
    `COMPOSE_SUGGEST_JSON`: request model equals the configured session model,
    prompt includes row context and draft, ghost renders at the cursor with
    theme token, modal layer is enabled, Tab accepts `"finish the beta port"`
    into the editor, hides the ghost, disables the layer, and compose sends the
    accepted text through `session.prompt` with `delivery: "queue"` while
    `session.generate` stays uncalled.
  - Checks assert installed `suggest.js`, drive output, and the new
    `opencode-tui.compose.suggestions` behavior. Doctor requires
    `opencode/tui/suggest.js`.
- `README.md`,
  `.agents/skills/verify-opencode-project-status/{SKILL.md,features/opencode-project-status-tui.md,features/README.md}`
  - Document suggestions in the compose dialog, session model use, delay,
    Tab/Alt+Right/Esc behavior, runtime-module imports/fallback, installer
    layout, and fake-host verification limits.

## Verification results

### Unit tests

Command: `npm test`

Result: `55` tests, `55` passed, `0` failed
(`verify/unit-tests.log`).

### Project-local verification skill

Command:

```sh
VERIFY_RUN_ID=20261221-board-composer-suggest \
  bash .agents/skills/verify-opencode-project-status/scripts/verify.sh all
```

Result: exit `0`, `ASSERTIONS: 127 passed, 0 failed`. Scratch
`/tmp/verify-opencode-project-status-20261221-board-composer-suggest` was
removed by cleanup.

Key assertions:

- `opencode-tui.install.layout` — installed `suggest.js` at `0600` in `0700`
  plugin dir along with the other files; server/unrelated files untouched.
- `opencode-tui.compose.suggestions` — session model request, prompt row
  context/draft, ghost text/position/theme token, modal layer enabled, Tab
  accept into editor, ghost hidden and layer disabled after accept, accepted
  text sent through `session.prompt` with `delivery: "queue"`, and
  `session.generate` never called.
- Existing compose select/arg/cancel/unmatched/no-dialog/no-session/error/
  no-prompt-api/fallback assertions all pass unchanged.

Drive log (`verify/opencode-tui-drive.log`) shows the suggestion journey:

```text
COMPOSE_SUGGEST_REQUEST model=verify-provider/verify-model variant=fast promptHasRowContext=true promptHasDraft=true
COMPOSE_SUGGEST_GHOST text=" port" left=17 top=8 fg=#9398a2 layerEnabled=true
COMPOSE_SUGGEST_ACCEPT text="finish the beta port" ghostHidden=true layerEnabled=false
```

### Visual proof

- `visual-proof/verify-drive.png` — terminal-style render of the real
  fake-host verification output (`1,404,005` bytes, PNG magic
  `89504e470d0a1a0a`).
- `visual-proof/index.md` — capture command, timestamp, source, limits.

### Repo gates

- `node enforce/evidence-check.mjs commits --repo . --range origin/main..HEAD --strict`
- `bash /home/donomarchym/.agents/skills/chief-dispatch/scripts/check-repo-ready.sh . --ship`

## Tradeoffs

- Suggestions use only the session's current model through
  `client.experimental.generate.text`; there is no per-plugin model selector or
  settings UI. Missing `ui.model.current()` or a missing generate API leaves
  suggestions off.
- Node cannot resolve `opentui:runtime-module:*`, so suggestions stay off
  outside the OpenCode TUI unless tests inject `context.suggestionRuntime`; the
  real TUI JSX path is not exercised by Node tests.
- Escape dismisses the current suggestion but the same draft does not
  immediately re-request one until the user edits the text again.

## NOT VERIFIED

- Live OpenCode TUI runtime loading/rendering of the suggestion overlay, real
  `opentui:runtime-module:%40opentui%2Fsolid` and
  `opentui:runtime-module:solid-js` resolution, and live dialog editor focus:
  fake-host plus injected runtime only; no live TUI was launched.
- Live model continuation quality or provider call: no real provider was
  called; the fake host returns a scripted continuation.
- Live `~/.config/opencode` install/apply: not touched; owner/Chief reinstall
  step.
- Isolated real OpenCode runtime attempt still fails in this sandbox at
  localhost bind denial (`ServeError (cause: Error: permission denied
  127.0.0.1:0)`, stderr `Standalone server exited before reporting
  readiness`) recorded under `verify/opencode-real-runtime-server.log`.
- Independent verification: pending fresh verifier; no `verifier-report.md`
  written by the builder.

## Scope and safety

- Only files in this repository on branch `feat/board-composer-suggestions`
  were edited. No upstream `opencode-autosuggestions` source was copied; the
  cached upstream dist was read only for API/specifier facts.
- No writes to `~/.config/opencode`, `~/.agents`, `~/.moshi`, or
  `~/.local/state`; verification used temp HOME/XDG/scratch directories only.
- No secrets in code or tests; no network or real provider call; zero new npm
  dependencies.
