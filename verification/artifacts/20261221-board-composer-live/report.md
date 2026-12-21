# Board composer live dialog disappearance fix report

Run ID: `20261221-board-composer-live`
Date: 2026-12-21
Repo: `~/Work/opencode-project-status`
Branch: `fix/board-composer-live-glitch` (base `origin/main` `21d6c20`)

## Goal and finish condition

Fix the owner-reported live regression at `21d6c20`: in the custom board
composer (`<leader>v`), pressing Tab or space still made the dialog glitch and
disappear, leaving only a thin grey line where the top of the dialog was.

Finish condition met: root cause proven from the real host binary contract,
fix committed on a new branch from fresh `origin/main`, unit tests green,
`verify.sh all` green with a host-accurate fake-host regression that fails the
old code and passes the new code, strict commit evidence and ship readiness
pass, and report + visual proof are committed under this run ID. Local commits
only; no push, no PR, no host `~/.config` edits.

## Root cause (host evidence from `/usr/lib/opencode/opencode`)

The bug is in the hand-built custom dialog tree in `compose-dialog.js` and the
Solid `Show` memo ghost in `suggest.js`, not in the model request, keymap
dispatch, or the earlier `Show` accessor path. The real host's
`@opentui/solid` runtime treats `insert(parent, dynamicChild)` as a replacement
for the parent's entire child list, not as an append of one child. When the
dynamic value turns `undefined`, the reconciler clears every child of the
parent, including the dialog's static header, textarea, and hint siblings.

Exact host code in `/usr/lib/opencode/opencode` (byte offsets from the host
binary):

- `@opentui/solid` runtime wrapper `$A` at `173342272` exposes `insert` as `N`
  at `173342477` and `createComponent` as `Uc` at `173293173`:

```js
function Uc(e,t){ ... return En(()=>e(t||{})) }
function N(Q,f,C,G){ if(C!==void 0&&!G)G=[]; if(typeof f!=="function")return Z(Q,f,G,C); qC((k)=>Z(Q,f(),k,C),G) }
function Z(Q,f,C,G,k){
  while(typeof C==="function")C=C();
  if(f===C)return C;
  ...
  else if(f==null||x==="boolean")C=j(Q,C,G);
  else if(x==="function")return qC(()=>{let W=f();while(typeof W==="function")W=W();C=Z(Q,W,C,G)}),()=>C;
  ...
}
```

- The clearing happens in `j` at `173344439` when no anchor is supplied:

```js
function j(Q,f,C,G){
  if(C===void 0){
    let x;
    while(x=K(Q))m(Q,x);   // remove EVERY child of parent Q
    return G&&u(Q,G),G??""
  }
  ...
}
```

- Solid `Show` (`w`) at `173296392` returns a memo accessor. For a zero-argument
  children function it returns the function itself as the memo value, which the
  `insert` wrapper then unwraps; when `when` becomes falsy the memo returns
  `undefined`, reaching `j(parent, ..., undefined)` above.
- The custom dialog renderer built its tree with `insertNode(root, padded)` for
  the header/textarea/hints and then attached the ghost with
  `insert(root, ghostShowMemo)`. Initially `when` was falsy and `prev` was also
  `undefined`, so `Z` returned early (`f===C`) and the dialog opened normally.
  Once a suggestion appeared, `insert` appended the ghost box. On the next key
  that hid the ghost (`space` through `onContentChange -> refresh -> hide`, or
  `Tab` accept through `acceptAll -> hide`), the Show memo returned `undefined`;
  `Z` unwrapped the previous cleanup to the ghost box and called
  `j(root, box, undefined)`, which removed **all** children of `root` (the
  padded header/textarea/hints and the ghost box). The dialog portal/root
  remained as a thin empty line, matching the owner's "disappears less one thin
  grey line which was the top of the dialog".
- This is not the plugin error boundary: `Xh` at `183880850` /
  `onCrash:()=>t.dialog.clear()` at `183875423` only clears on a render/update
  throw. The reconciler clear is silent, so no crash toast is emitted and no
  TUI crash appears in `~/.local/share/opencode/log/opencode.log` (the log is
  the server/CLI log only). The prior `Show` accessor throw was already fixed
  in `21d6c20`; this live failure is the next host contract on the same path.

## Hypotheses tested

1. **Render/effect throw hits the plugin error boundary and clears the
   dialog.** Disproven for this symptom. No throw is required; `Z`/`j` silently
   removes the dialog children. The error boundary offsets were inspected but
   are not on this trigger path.
2. **Missing stock `Sn` shell / `gH` focus / textarea props causes unmount on
   first key.** Disproven as the Tab/space root cause. `CD` at `183788458` and
   `$gt` at `183879410` were audited; the custom dialog already rendered,
   focused, accepted model suggestions, and submitted. The disappearance came
   from the `insert(root, memo)` dynamic child contract, not from the shell
   layout or focus call. The stock `dialog.prompt` alternative was considered,
   but its dialog portal paints at `zIndex: 3000` above the app slot where the
   fallback ghost overlay lives (`Xq` at `183770514`), so keeping the in-dialog
   static ghost box is the smaller robust change.
3. **`onContentChange` args/timing or a disposed signal throws in a reactive
   effect.** Disproven as a throw; the handler does fire on the keystroke and
   calls `hide()`, but `hide()` sets the ghost signal to `undefined`, and that
   signal transition triggers the host reconciler clear described above.
4. **Space key name differs or ghost re-request races the render.** Disproven.
   Host `Qp.handleKeyPress` inserts `e.name === "space"` and textarea
   `onContentChange` reaches `suggestions.refresh()`. Both Tab accept and space
   share the hide transition that clears the root's children.

## Fix

- `opencode/tui/suggest.js`
  - `createGhostNodeFromSignal` now builds a static absolute-positioned `box`
    with a static `text` child and returns it directly. It no longer creates or
    returns a Solid `Show` memo.
  - Visibility, `left`/`top`, and relative dialog origin are updated by a render
    effect (`runtime.effect`) that reads the raw ghost signal; the ghost text
    updates via `insert(text, accessor)` returning a string (never `undefined`),
    so the parent `text` only updates its own text node.
  - When hidden, the ghost box stays a static sibling with `visible: false`
    instead of being unmounted. Removing a dynamic child can no longer clear
    the dialog root's static children.
  - `loadOpentuiRuntime` no longer requires `Show`/`createComponent`; it loads
    only `createElement`, `setProp`, `insertNode`, `insert`, `effect`, and
    `createSignal`.
- `opencode/tui/compose-dialog.js`
  - `canUseCustomComposeDialog` no longer requires `createComponent`/`Show`.
  - `buildComposeDialogElement` attaches the ghost with `insertNode(root,
    ghostNode)` like the other static dialog children, never with `insert(root,
    ghostNode)`.
  - Header/textarea/hint layout, `dialog.prompt.submit` layer, escape-cancel
    layer, focus, and suggestion delivery are unchanged.
- Tests and drive harness model the real host contract:
  - `test/opencode-tui-plugin.test.js` and
    `.agents/skills/verify-opencode-project-status/scripts/opencode-tui-drive.mjs`
    gained `createHostAccurateRuntime`: `createComponent(Show, props)` returns a
    memo accessor function, and `insert(parent, dynamic)` clears all children
    of `parent` when the dynamic value becomes `undefined`/`null` (while
    `insertNode` siblings remain untouched), matching host `N`/`Z`/`j`.
  - The custom dialog tests assert the root and textarea stay mounted after
    Tab accept, Esc dismiss, and space typing; the drive logs
    `COMPOSE_DIALOG_TAB/ESC/SPACE ... textareaMounted=true` and
    `COMPOSE_DIALOG_JSON.space.staticChildrenMounted=true`.
- Docs updated: `README.md`,
  `.agents/skills/verify-opencode-project-status/features/opencode-project-status-tui.md`,
  `.agents/skills/verify-opencode-project-status/SKILL.md`.

## Before / after evidence

A/B against old plugin code (`origin/main` `21d6c20`) under the updated
host-accurate harness is recorded in `verify/root-cause-ab.log`:

- Old code + updated unit harness fails at
  `test/opencode-tui-plugin.test.js` ("compose custom dialog accepts one word,
  and typing a space hides the ghost without closing the dialog") with
  `AssertionError: dialog must contain a textarea` after space hides the ghost.
- Old code + updated drive harness fails `opencode-tui.compose.dialog` with
  `opencode-tui-drive.mjs failed: Error: custom compose dialog must contain a
  textarea` after Tab accept hides the ghost (after `COMPOSE_DIALOG_OPEN`
  logged normally).
- Fixed code passes the same unit tests and drive:
  - `npm test`: 59 tests, 59 passed, 0 failed.
  - `VERIFY_RUN_ID=20261221-board-composer-live bash
    .agents/skills/verify-opencode-project-status/scripts/verify.sh all`:
    exit 0, `ASSERTIONS: 129 passed, 0 failed`.
  - Drive lines in `verify/opencode-tui-drive.log`:

```text
COMPOSE_DIALOG_OPEN showCalls=1 focused=true clearCalls=0
COMPOSE_DIALOG_TAB text="finish the beta port now" ghostHidden=true layerEnabled=false textareaMounted=true
COMPOSE_DIALOG_WORD text="finish the beta port " remainder="now" layerEnabled=true
COMPOSE_DIALOG_ESC cleared=0 dialogOpen=true layerEnabled=false textareaMounted=true
COMPOSE_DIALOG_SPACE cleared=0 dialogOpen=true layerEnabled=false textareaMounted=true
COMPOSE_DIALOG_ENTER ok=true delivery=queue sentTail="finish the beta port" generateCalls=0
```

- `COMPOSE_DIALOG_JSON` records `tab.textareaMounted=true`,
  `escape.textareaMounted=true`, `space.textareaMounted=true`,
  `space.staticChildrenMounted=true`, ghost relative coordinates `left=55`,
  `top=7` from root origin `(20, 5)`, and Enter sending via `session.prompt`
  with `delivery: "queue"` and `session.generate` uncalled.
- Visual proof: `visual-proof/verify-drive.png` and
  `visual-proof/index.md` were generated from the real verification logs by
  `drive visual-proof`.

## Repo gates

- `npm test` — 59 passed, 0 failed.
- `VERIFY_RUN_ID=20261221-board-composer-live bash
  .agents/skills/verify-opencode-project-status/scripts/verify.sh all` — exit
  0, 129 assertions passed, 0 failed, scratch cleaned.
- `node enforce/evidence-check.mjs commits --repo . --range origin/main..HEAD
  --strict` — exit 0, output `evidence OK`.
- `bash /home/donomarchym/.agents/skills/chief-dispatch/scripts/check-repo-ready.sh
  --ship .` — exit 0, output `READY: . (ship mode)` with `PASS: ship branch:
  fix/board-composer-live-glitch`, `PASS: no uncommitted tracked changes`,
  `PASS: commits ahead of origin/main: 1`, `PASS: strict commit evidence
  resolves for origin/main..HEAD`, and `PASS: committed verification artifacts
  exist under verification/artifacts/`.

## Skipped items, blockers, decisions

- Live OpenCode TUI reinstall/apply at `~/.config/opencode` was not performed
  (sandbox forbids editing `~/.config`; no nono profile change requested). The
  owner still needs to reinstall this branch's plugin and retest the live
  dialog.
- No live TUI launch is possible in this sandbox (`opencode` runtime server
  bind is denied with `permission denied 127.0.0.1:0`); the host binary was
  read-only inspected and the host contract is reproduced by the updated
  fake host. Live TUI behavior remains NOT VERIFIED here.
- No push, no PR, local commits only. No `~/.pi`, `~/.moshi`, or
  `~/.config/pi` reads/writes; no host files edited.
