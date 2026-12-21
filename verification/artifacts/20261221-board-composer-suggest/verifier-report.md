# Independent verifier report: board composer suggestions

Verdict: **PASS**

- Repo: `opencode-project-status`
- Branch: `feat/board-composer-suggestions`
- Base: `origin/main` `29fcbb8`
- Verified HEAD: `cec1dd0` (builder commits `3e06665`, `0a89a76`, `c907817`, `cec1dd0`)
- Verifier: fresh read-only verifier; did not write the feature; only this
  report was added.

Goal: verify that the compose dialog gets a thin repo-owned suggestion layer
(`opencode/tui/suggest.js`, hooked into `opencode/tui/compose.js`) that asks the
session's current model for a continuation with row context and draft, renders
cursor ghost text through an `app` slot overlay, and handles Tab / Alt+Right /
Esc through a modal keymap layer enabled only while a suggestion is visible,
without changing the existing compose send path.

## Checklist

### 1. Diff scope, provenance, evidence lines

- Command: `git diff --name-status origin/main..HEAD`
- Result: PASS. 60 files, all under this repo. Core feature files:
  `A opencode/tui/suggest.js`, `M opencode/tui/compose.js`,
  `M test/opencode-tui-plugin.test.js`; supporting installer/test/doc/verify
  files: `M opencode/install-tui.mjs` (installs `suggest.js` so the installed
  fake-host drive can load it), `M test/opencode-tui-install.test.js`,
  `M README.md`, `M .agents/skills/verify-opencode-project-status/{SKILL.md,features/README.md,features/opencode-project-status-tui.md,scripts/checks.mjs,scripts/opencode-tui-drive.mjs,scripts/verify.sh}`,
  and `A verification/artifacts/20261221-board-composer-suggest/**`. No host
  config (`~/.config/opencode`, `~/.agents`, `~/.moshi`, `~/.local/state`) was
  touched. No npm dependency changes.
- Own implementation, not vendored upstream: PASS. `opencode/tui/suggest.js`
  is 480 lines of repo-owned code with its own prompt builder, parser,
  controller, polling, abort/stale handling, overlay, and layer. Compared
  against the single cached upstream file
  `opencode-autosuggestions/dist/tui.js` (1201 lines); the upstream plugin
  targets `traits.role === "prompt"` main-composer editors, has model/tier
  selection, transcript/follow-up logic, and a different parser/prompt. Only
  host API shapes (`currentFocusedEditor`, cursor cell arithmetic, signal/Show
  overlay) are shared.
- Evidence lines: PASS. All four commits carry `Evidence:` lines; strict
  evidence check resolved them (see gates below).

### 2. Code review (`opencode/tui/suggest.js`, `opencode/tui/compose.js`)

- Controller lifecycle: PASS. `composeFromProjectStatus` creates and starts
  the controller immediately before `dialog.prompt` and stops it in `finally`
  for cancel, dialog error, and success. `stop()` clears the debounce timer and
  poll interval, aborts the in-flight `AbortController`, hides the overlay via
  `setGhost(undefined)`, and clears `shared.active` so the layer's `enabled`
  becomes false. No timers or requests remain after close; poll interval is
  unref'd.
- Session model and call: PASS. `sessionModel(context)` reads
  `context.ui.model.current()`, maps to `{ providerID, id: modelID, variant? }`,
  returns undefined silently when missing/invalid, and calls
  `context.client.experimental.generate.text({ prompt, model }, { signal })`.
  No hardcoded model.
- Prompt contents and short drafts: PASS. `buildSuggestionPrompt` includes row
  subject/status/description and the draft; `completableDraft` requires at
  least 3 non-whitespace characters, so whitespace-only/short drafts make no
  request.
- Stale replies and errors: PASS. A changed draft aborts the previous request
  and a reply is dropped unless `stopped`, not aborted, same controller, same
  draft (`lastText === text`), same editor, and `editor.plainText === text`
  still hold. Generate errors are caught silently with no toast; compose
  continues and can still send.
- `parseCompletion(draft, raw)`: PASS with a note. Own rules return the suffix
  with no trailing whitespace: first non-empty line, wrapping quotes/backticks
  stripped, `NONE` rejected, draft-prefixed or continuation-only with a joining
  space, reply equal to draft or a prefix of draft rejected, repeated draft
  rejected, empty rejected, suffix over 240 chars rejected, suffix never
  contains a newline. Edge cases probed directly with Node:
  `("get it","get it done")->" done"`, `("get it","done")->" done"`,
  quoted/backtick prefixed replies work, `("get it","get it")->""`,
  `("get it now","get it")->""`, `("get it","get it get it")->""`, `NONE->""`,
  overlong->`""`. Multi-line reply behavior: `("get it","get it done\nmore text")`
  keeps only the first non-empty line (`" done"`) and never returns a newline;
  this matches the updated feature doc ("first non-empty line") and is safe for
  single-line ghost text.
- Overlay rendering/clipping: PASS. Ghost is rendered at
  `editor.x + visualCursor.visualCol`, `editor.y + visualCursor.visualRow`,
  `position:"absolute"`, `height:1`, `zIndex:1000`, `wrapMode:"none"`,
  `fg: theme.text.muted`; `clipGhost` clips to `editor.x + width - x` with an
  ellipsis (empty when no room). Hidden when no suggestion, editor destroyed,
  or clipped text empty.
- Keymap layer: PASS. Lazily registered modal layer, priority 10 (above the
  dialog's escape layer priority 1), commands `tab`, `alt+right,alt+f,ctrl+right`,
  `escape`. `enabled` is `Boolean(active?.isOpen() && getGhost())` and host
  re-evaluates the factory, so it is false with no suggestion, true while a
  ghost is visible, false after accept/dismiss/stop. Tab sets
  `draft + rest` and `gotoBufferEnd`; word accept sets next word (plus trailing
  space) and re-renders remainder; Esc hides the suggestion and returns handled
  without closing the dialog. With no suggestion the layer is disabled, so Esc
  reaches the dialog cancel path and Enter is untouched.
- Send path unchanged: PASS. Accepted text lives in the dialog editor
  (`plainText`); the fake host's confirm resolves the editor's `plainText`; the
  accepted text is sent through the unchanged `client.session.prompt({ sessionID,
  text, delivery: "queue" })` path and `metadata.lastDispatch` write, with
  `session.generate` never called.
- Runtime import isolation: PASS. `suggest.js` has no static `opentui:` import;
  `loadOpentuiRuntime()` uses dynamic `import()` inside try/catch, and
  `registerShared` catches failures and returns null, leaving suggestions off.
  Node tests/drive inject `context.suggestionRuntime` / `suggestionRuntime`
  options. A failed import cannot throw out of compose.

### 3. Unit tests

- Command: `npm test`
- Result: PASS. Exit 0; `55` tests, `55` pass, `0` fail, `0` skipped.
- New fake-host tests cover: parse rules; session-model request with row context
  and draft; ghost render/position/theme; modal layer enabled; Tab accept into
  editor and full compose send through `session.prompt`; Alt+Right word accept
  with remainder ghost; Esc dismiss keeping the dialog open; no-suggestion layer
  disabled and Esc cancels the dialog; stale reply dropped after draft change
  (old signal aborted); whitespace/short drafts and missing session model skip
  silently; generate error silent with compose still sending; dialog error
  stops the controller and lazy slot/layer registration is reused across
  composes.

### 4. Verification harness and repo gates

- Fresh harness run:
  `VERIFY_RUN_ID=20261221-board-composer-suggest-verify bash .agents/skills/verify-opencode-project-status/scripts/verify.sh all`
  Result: exit 0; `ASSERTIONS: 127 passed, 0 failed`; all steps exit 0 except
  the documented `opencode-real-runtime` attempt exit 1 (sandbox localhost bind
  denial). Scratch cleaned. The fresh untracked artifact directory was removed
  after recording results so only this report is added.
- Fresh drive log showed the real fake-host suggestion journey:
  - `COMPOSE_SUGGEST_REQUEST model=verify-provider/verify-model variant=fast promptHasRowContext=true promptHasDraft=true`
  - `COMPOSE_SUGGEST_GHOST text=" port" left=17 top=8 fg=#9398a2 layerEnabled=true`
  - `COMPOSE_SUGGEST_ACCEPT text="finish the beta port" ghostHidden=true layerEnabled=false`
  - `COMPOSE_SUGGEST_JSON` shows `model` `{providerID:"verify-provider",id:"verify-model",variant:"fast"}`, modal priority 10, dialog editor text `finish the beta port`, `sessionPromptCalls` with `delivery:"queue"`, and `generateCalls:0`.
- `node enforce/evidence-check.mjs commits --repo . --range origin/main..HEAD --strict`
  Result: exit 0 (`evidence OK`).
- `bash /home/donomarchym/.agents/skills/chief-dispatch/scripts/check-repo-ready.sh . --ship`
  Result: exit 0 (`READY: . (ship mode)`), including no uncommitted tracked
  changes, strict commit evidence resolved, and committed verification
  artifacts present.

### 5. Committed verification evidence

- `verification/artifacts/20261221-board-composer-suggest/report.md` exists and
  describes the feature, commands, results, tradeoffs, and NOT VERIFIED list.
- `verification/artifacts/20261221-board-composer-suggest/visual-proof/verify-drive.png`
  exists, is `1,403,452` bytes with PNG magic `89 50 4e 47 0d 0a 1a 0a`;
  `visual-proof/index.md` records capture command, timestamp, source, and limits.
- `verify/opencode-tui-drive.log` and `verify/summary.txt` contain the
  `COMPOSE_SUGGEST_REQUEST`, `COMPOSE_SUGGEST_GHOST`, `COMPOSE_SUGGEST_ACCEPT`,
  and `COMPOSE_SUGGEST_JSON` lines from a real fake-host drive.
- NOT VERIFIED list is accurate: live OpenCode TUI loading/render/overlay and
  real runtime-module resolution, live dialog editor focus, live model
  continuation/provider call, live Tab accept/keybinding in a real TUI, and live
  `~/.config/opencode` install/apply are not covered; the isolated real OpenCode
  server attempt still fails at sandbox localhost bind denial.

## Notes

- The kickoff's file list did not name `opencode/install-tui.mjs` and
  `test/opencode-tui-install.test.js`; both changes are limited to installing
  and asserting the new `suggest.js` alongside the existing TUI plugin files.
  Required by the documented installed layout and the fake-host drive, no host
  config and no unrelated behavior changed.
- No scope or safety denial occurred in this verifier session. The `file`
  utility printed a Landlock initialisation error once; PNG magic/size were
  checked with `od` and `stat` instead.

## Skipped items

- Live OpenCode TUI run, real provider call, and real host install/apply remain
  NOT VERIFIED by design (no live TUI started, no host state written).

## Result

PASS. All checklist items verified. Only this report file was added on the
feature branch; the report commit diff contains no other file.
