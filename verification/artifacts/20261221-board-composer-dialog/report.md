# Board composer suggestion dialog fix report

Run ID: `20261221-board-composer-dialog`
Date: 2026-12-21
Repo: `~/Work/opencode-project-status`
Branch: `fix/board-composer-suggest-dialog` (base `origin/main` `29fcbb8`, prior
`main` commit `32fcb6d`)

## Goal and finish condition

Fix the live bug in the board composer suggestion dialog (`<leader>v`): the
compose dialog rendered and typing showed ghost text, but **Tab did not accept**
and **pressing space made the dialog glitch and disappear**. Ship a root-cause
fix on the existing branch with unit tests, fake-host drive coverage, rendered
visual proof, and passing repo gates.

Finish condition met in this repo: the board compose dialog is structurally
sound with suggestions and covered for Tab accept, word accept, Esc dismiss
without closing the dialog, space/typing without closing or glitching, and
Enter submit through `client.session.prompt({ sessionID, text, delivery:
"queue" })`. The host `~/.config/opencode` apply step is blocked by the sandbox
(see Blockers); the repository plugin files are ready to install.

## Root cause (found in `/usr/lib/opencode/opencode`)

The live bugs were two host-contract mismatches in the previous suggestion
implementation, not a problem with the model request or ghost positioning.

### 1. Tab was a no-op: the keymap layer factory runs inside a Solid effect, and the layer short-circuited before reading the ghost signal

Host keymap layer registration in `/usr/lib/opencode/opencode`:

- Plugin keymap bridge at `183876878` registers layers by calling
  `rt.createLayer(c)` inside a root/owner:
  `validateCommands(En(c).commands); ... V1((m)=>{ ... rt.createLayer(c) }, p??t.owner)`.
- `Co` (`createLayer`) at `181885862` wraps the layer factory in `hn`:
  `hn(()=>{ let d=s(), ...; return {...d, ...}})`.
- `hn` at `181883030` runs the factory inside `gH` (Solid `createEffect`):
  `function hn(s){let i=Sn(Lr());EH(()=>i(void 0)),gH(()=>{let a=s(), ... i(f)})}`.
- Solid `createEffect` (`gH`) at `173279801` tracks only signals that are
  **actually read synchronously** during the effect run.

The previous `suggestionLayer` computed:

```js
enabled: Boolean(shared.active?.isOpen() && shared.getGhost?.())
```

The layer is registered before the compose controller starts, when
`shared.active` is still `null`. Optional chaining short-circuited, so
`shared.getGhost()` was never called during the factory execution. The keymap
effect therefore never subscribed to the ghost signal; when the suggestion
appeared later, the layer's `enabled` stayed `false` forever and `Tab` had no
layer command to dispatch.

### 2. Space made the dialog disappear: Solid `Show`'s children accessor throws after `when` becomes falsy, and the plugin dialog error boundary calls `dialog.clear()`

Host Solid `Show` at `173296392`:

```js
function w(e){
  ...
  return B(()=>{
    let s=n();
    if(s){
      let i=e.children;
      return typeof i==="function" && i.length>0
        ? En(()=>i(t ? s : ()=>{ if(!En(n)) throw _e("Show"); return r() }))
        : i;
    }
    return e.fallback;
  }, void 0, void 0);
}
```

The previous ghost builder passed a children function that received that
accessor and read it again from inside a reactive text/update callback. Typing
a space fires the dialog's `onContentChange` -> `suggestions.refresh()` ->
`onDraftChange()` -> `hide()`, which sets the ghost signal to `undefined`. The
`Show` `when` becomes falsy; the still-live reactive update then reads the
accessor and hits `if(!En(n)) throw _e("Show")`.

Host plugin dialogs are wrapped in error boundary `Xh` at `183880850`:

```js
function Xh(e){
  let t=K$();
  return A(WC,{
    fallback:(r)=>(v$(()=>{
      t.show({variant:"error", title:"Plugin", message:`${e.id} crashed in ${e.where}: ${p$(r)}`}),
      e.onCrash?.()
    }), null),
    get children(){ return A(Kgt,{ get children(){ return e.children }}) }
  });
}
```

and the dialog host installs it with `onCrash:()=>t.dialog.clear()` at
`183875423`. The thrown `Show` error therefore cleared the compose dialog —
matching the live "glitches and disappears after I press space" symptom.

### 3. Supporting host contracts that shaped the fix

- `@opentui/solid` runtime export `createElement` at `173347277` accepts the
  tag only: `createElement(o){ ... let i=ve(o) ... }`. The earlier builder
  passed props as a second argument to `createElement`, which the host ignores;
  props must be applied with `setProp`, children attached with `insertNode` /
  `insert` (runtime export list at `173299324`, export map `JdH` at
  `173300037`).
- The host's `dialog.prompt` (`CD` at `183788458`) registers its own
  priority-1 modal layer targeted at its editor signal:
  `{mode:"modal", target:o, enabled:o()!==void 0&&!e.busy, priority:1,
  commands:[{id:"dialog.prompt.submit", ...}]}` and an escape layer.
  `dialog.prompt.submit` is bound to `return` by default at `173378623`.
  Dialog chrome (`Xq` at `183770514`) renders the dialog in a portal
  (`position:absolute`, `zIndex:3000`) above app slots, so a ghost painted in
  an `app` slot overlay sits behind the dialog and cannot be a sibling of the
  prompt textarea. `ui.dialog.show` (`$gt` at `183879410`) renders arbitrary
  plugin content through `Xh`; keymap dispatch (`ze` at `181837025`) matches
  command targets against `getFocusedTarget()` at `181822402`.

## Fix

- `opencode/tui/suggest.js`
  - `suggestionLayer(shared)` reads `const ghost = shared.getGhost?.()`
    unconditionally before constructing the layer descriptor and uses
    `enabled: Boolean(ghost)`, so the host keymap effect tracks the signal even
    when registration happens before the controller starts.
  - `createGhostNodeFromSignal` builds the box/text with `setProp`,
    `insertNode`, and reactive `insert` text updates on the raw ghost signal.
    It never captures or reads the Solid `Show` children accessor; `children`
    is a zero-argument function reading `getGhost()` directly, and `hide()`
    sets the signal to a plain `undefined`.
    `loadOpentuiRuntime()` now also requires and returns `setProp`,
    `insertNode`, `createTextNode`, `insert`, and `effect`.
  - Added `refresh()` on the controller (and exported
    `createDialogGhostNode`, `setDialogGhostOrigin`, `awaitSuggestionRuntime`,
    `resolveSuggestionRuntime`) so the custom dialog can render the ghost in
    its own tree relative to the dialog root and hide it on the same
    keystroke instead of waiting for the 80 ms poll.
- `opencode/tui/compose-dialog.js` (new)
  - Custom compose dialog via `ui.dialog.show` built from host runtime
    primitives: root `box` (column, width 100%, padded), header row with
    subject and `esc` hint, single-line `textarea` (height 1, `wrapMode:
    "none"`, placeholder/colors, `onKeyDown`, `onContentChange`), hint line,
    and the suggestion ghost inserted as a sibling of the textarea so it paints
    above the textarea inside the dialog portal. Focus is set after layout with
    `setTimeout(..., 1)` and `gotoLineEnd()`.
  - Registers a priority-1 modal layer targeting the textarea signal for the
    host `dialog.prompt.submit` command (`Enter`) and a priority-1 modal
    escape-cancel layer; both layers reactively disable when the dialog
    finishes via `getOpen()` / `getEditor()` signals (the plugin keymap bridge
    has no layer disposer). Submit and cancel clear the dialog, resolve the
    promise, and clear signals.
  - Falls back to `ui.dialog.prompt` when `ui.dialog.show/clear` or runtime
    primitives are unavailable; the fallback suggestion path still uses the
    app-slot overlay.
- `opencode/tui/compose.js`
  - Passes `onInput: () => suggestions.refresh()` to the dialog so ghost
    hide/update happens on the same `onContentChange` event as typing a space
    or any other character. Tab/word/Esc bindings remain on the suggestion
    modal layer; Enter remains the dialog submit command; dispatch still uses
    `buildComposePrompt` and `client.session.prompt({..., delivery:"queue"})`.
- `opencode/install-tui.mjs`
  - Installs `compose-dialog.js` alongside the other TUI files; usage text
    lists it.
- `test/opencode-tui-plugin.test.js`
  - Fake host models real Solid reactivity with `createTrackedSignal`,
    `createTrackedEffect`, `createTrackedLayer`, and `strictShowAccessor`:
    layer factories only track signals actually read and `Show` accessor throws
    after `when` becomes falsy. Added the custom-dialog test covering dialog
    tree ghost, focus, Tab accept, word accept/remainder, Esc dismiss without
    closing, space typing without closing/glitch, Enter submit via
    `session.prompt`, and disabled layers after finish.
- `.agents/skills/verify-opencode-project-status/scripts/opencode-tui-drive.mjs`,
  `checks.mjs`, `verify.sh`
  - Fake host gained `dialog.show/clear`, tracked layers/signals/effects,
    strict dialog `Show`, and a custom compose dialog journey logging
    `COMPOSE_DIALOG_OPEN/TAB/WORD/ESC/SPACE/ENTER/JSON`. New check
    `opencode-tui.compose.dialog` asserts root flex direction, single-line
    focused textarea, ghost text/relative coordinates, Tab/word/Esc/space/
    Enter behavior, three generate calls, and no `session.generate` fallback.
  - Installer layout/validation lists `compose-dialog.js`; drive summary and
    visual proof description mention the custom dialog journey.
- Docs updated: `README.md`,
  `.agents/skills/verify-opencode-project-status/{SKILL.md,
  features/README.md, features/opencode-project-status-tui.md}`.

## Before / after evidence

### A/B reproduction against the fixed test harness

`verify/root-cause-ab.log` records two temporary pre-fix variants run in
`/tmp/ab-short` and `/tmp/ab-show`:

- Restoring the short-circuited layer expression reproduces
  `compose custom dialog renders the suggestion ghost relative to the dialog
  root and submit sends` failing at `test/opencode-tui-plugin.test.js:1984`
  with `false !== true` (layer `enabled` was never observed as true), plus
  other dialog suggestion tests timing out waiting for the enabled layer.
- Restoring the `Show` children-accessor capture reproduces
  `Error: Show accessor read after falsy` at
  `test/opencode-tui-plugin.test.js:90`, triggered from
  `hide()` -> `shared.setGhost(undefined)` during Tab accept and from
  `onDraftChange()` -> `refresh()` during the space/typing path.

### Before (prior implementation / prior verification run)

- Prior unit suite: `55` tests passed, `0` failed
  (`verification/artifacts/20261221-board-composer-suggest/verify/unit-tests.log`),
  but the old fake host did not model real Solid signal tracking or the host
  `Show` accessor throw, so the live bugs were not caught.
- Prior drive (`verification/artifacts/20261221-board-composer-suggest/verify/opencode-tui-drive.log`)
  only exercised the fallback `ui.dialog.prompt` path with an app-slot ghost
  and `COMPOSE_SUGGEST_*` lines; it had no custom dialog tree or
  space/Enter/Esc custom journey.
- The old layer enabled expression and old `Show` children accessor were the
  two pre-fix forms reproduced in `verify/root-cause-ab.log`.

### After (this run)

- Unit tests: `59` tests, `59` passed, `0` failed
  (`verify/unit-tests.log`).
- Project verification: `ASSERTIONS: 129 passed, 0 failed`
  (`verify/assertions.log`), including
  `PASS opencode-tui.compose.dialog custom compose dialog rendered the ghost
  inside the dialog tree, accepted Tab and word suggestions, dismissed
  suggestion on Esc without closing, survived typing a space without
  glitching/closing, and sent via session.prompt on Enter`.
- Drive log lines 129–134 (`verify/opencode-tui-drive.log`):

```text
COMPOSE_DIALOG_OPEN showCalls=1 focused=true clearCalls=0
COMPOSE_DIALOG_TAB text="finish the beta port now" ghostHidden=true layerEnabled=false
COMPOSE_DIALOG_WORD text="finish the beta port " remainder="now" layerEnabled=true
COMPOSE_DIALOG_ESC cleared=0 dialogOpen=true layerEnabled=false
COMPOSE_DIALOG_SPACE cleared=0 dialogOpen=true layerEnabled=false
COMPOSE_DIALOG_ENTER ok=true delivery=queue sentTail="finish the beta port" generateCalls=0
```

`COMPOSE_DIALOG_JSON` asserts the ghost is inside the dialog root
(`relativeRootX=20`, `relativeRootY=5`, `left=55`, `top=7`), textarea height 1,
wrapMode `none`, focused `true`, word accept leaves the expected remainder
`"now"`, Esc and space keep `dialogOpen=true` with `clearCalls=0`, Enter sends
through `session.prompt` with `delivery: "queue"` and calls `dialog.clear`
exactly once while `session.generate` stays at 0.

### Visual proof

- `visual-proof/verify-drive.png` — terminal-style render of the real
  verification output (`1,398,599` bytes, PNG magic `89504e470d0a1a0a`).
- `visual-proof/index.md` — capture command, timestamp, source text, and
  limits (headless fake-host output, not an interactive TUI screenshot).

## Repo gates

Commands run on this branch:

- `npm test` — 59 tests passed, 0 failed.
- `VERIFY_RUN_ID=20261221-board-composer-dialog bash .agents/skills/verify-opencode-project-status/scripts/verify.sh all` — exit 0, 129 assertions passed, 0 failed.
- `node enforce/evidence-check.mjs commits --repo . --range origin/main..HEAD --strict` — exit 0, output `evidence OK`.
- `bash /home/donomarchym/.agents/skills/chief-dispatch/scripts/check-repo-ready.sh --ship .` — exit 0, output `READY: . (ship mode)` with `PASS: ship branch: fix/board-composer-suggest-dialog`, `PASS: no uncommitted tracked changes`, `PASS: strict commit evidence resolves for origin/main..HEAD`, and `PASS: committed verification artifacts exist under verification/artifacts/`.

## Skipped items, blockers, decisions

### Blocker: host plugin install apply was refused by the sandbox

The owner-approved host apply step was attempted by running the repo installer
against `~/.config/opencode` after removing the previously installed plugin
files, but every `rm` of
`~/.config/opencode/plugins/opencode-project-status/{board,compose-dialog,compose,runtime,status,suggest,tui}.js`
returned `Permission denied` (`rm: cannot remove ...: Permission denied`).
The installed directory was left untouched (stale Dec 21 22:22 files; no nono
profile change requested). To apply this fix outside the sandbox, back up and
remove the old plugin directory (the installer refuses replaced files whose
content differs), then reinstall from the repo:

```sh
cp -a ~/.config/opencode/plugins/opencode-project-status /tmp/opencode-project-status-previous-$(date +%s)
rm -rf ~/.config/opencode/plugins/opencode-project-status
node opencode/install-tui.mjs install --config-dir ~/.config/opencode
```

A temporary backup of the old installed files exists at
`/tmp/opencode-project-status-previous` from the attempted apply.

### NOT VERIFIED

- Live OpenCode TUI loading, real `opentui:runtime-module:*` resolution, live
  dialog focus/rendering of the custom tree, and live model/provider
  suggestions: covered only by the fake TUI host and injected runtime. No live
  OpenCode TUI was launched; `verify/opencode-real-runtime-server.log` still
  records the sandbox localhost bind denial
  (`permission denied 127.0.0.1:0`).
- Live compose prompt send and live host plugin apply remain owner host steps
  because of the sandbox blocker above.
- Independent verifier report: not written by the builder; no push or PR was
  performed.

## Scope and safety

- Only files inside `~/Work/opencode-project-status` were edited/committed on
  `fix/board-composer-suggest-dialog`; local commits only, no push, no PR.
- No edits were made to host plugin files or nono profiles; the attempted host
  install was refused by the sandbox and the installed files remain unchanged.
- `~/.pi`, `~/.moshi`, and `~/.config/pi` were not read or edited; verification
  uses temp HOME/XDG/scratch directories and redacts the owner home path in
  committed logs.
- No secrets, network calls, real provider calls, or new npm dependencies; zero
  changes to server board behavior beyond the existing shared helper.
