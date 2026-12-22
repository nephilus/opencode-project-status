---
name: verify-opencode-project-status
description: Drive the installed OpenCode V2 project status server plugin (project_status tool and /project-status command with Chief-session gating) through a fake OpenCode V2 host, drive the installed OpenCode V2 TUI project-status sidebar-content board through a fake TUI host, and capture rendered terminal visual proof. Use when changing src/board.js, src/board-actions.js, opencode/plugin.js, opencode/install.mjs, opencode/tui/*, or opencode/install-tui.mjs.
---

# Verify opencode-project-status

This repo owns only the OpenCode side of the project status board. The
verification skill drives the real installed artifacts in temp HOME/XDG state:
`opencode/install.mjs` installs the OpenCode V2 server board plugin, where a
fake V2 host loads the installed plugin and drives `project_status`,
`/project-status`, Chief-session gating, and uninstall; and
`opencode/install-tui.mjs` installs the separate OpenCode V2 TUI
project-status sidebar plugin into its own `opencode-project-status` plugin
directory, where a fake TUI host drives real `sidebar.content`/`app` slots,
host sidebar toggle + keymap board toggle, auto-show, rendering/filtering,
missing/malformed boards,
watcher/session refresh, and uninstall. No network, no real provider key, and
no live `~/.config/opencode` access or writes outside the scratch directory and
verification artifacts.

See "Does not cover" for the live OpenCode server/TUI runtime limits.

## Launch

From the repository root, run doctor, unit tests, every feature, visual proof
capture, and cleanup:

```sh
VERIFY_RUN_ID=20261221-opencode-project-status-initial \
  bash .agents/skills/verify-opencode-project-status/scripts/verify.sh all
```

`<run-id>` names `verification/artifacts/<run-id>/`; for the initial split run
use `20261221-opencode-project-status-initial`. Scratch lives at
`${TMPDIR:-/tmp}/verify-opencode-project-status-<run-id>` and is removed by
`cleanup`. Evidence stays under `verification/artifacts/<run-id>/verify/` and
`verification/artifacts/<run-id>/visual-proof/`.

Step-by-step:

```sh
bash .agents/skills/verify-opencode-project-status/scripts/verify.sh doctor
bash .agents/skills/verify-opencode-project-status/scripts/verify.sh drive opencode
bash .agents/skills/verify-opencode-project-status/scripts/verify.sh drive opencode-tui
bash .agents/skills/verify-opencode-project-status/scripts/verify.sh drive visual-proof
bash .agents/skills/verify-opencode-project-status/scripts/verify.sh cleanup
```

## Doctor

```sh
bash .agents/skills/verify-opencode-project-status/scripts/verify.sh doctor
```

Read-only environment/repo check. Requires Node >= 22 and
`~/.agents/pstack/enforce/capture-proof` (override with `CAPTURE_PROOF`). Checks
required repo files, `enforce/evidence-check.mjs` executable,
`.pstack/evidence.yml` `strict: true`, workflow wiring, no `/home/` path in
`src/` or `opencode/`, and scratch outside the repo. Writes `verify/doctor.log`
and `PASS`/`FAIL` lines to `verify/assertions.log`; exit 0 means worth driving.

## Drive

```sh
bash .agents/skills/verify-opencode-project-status/scripts/verify.sh drive [feature ...]
```

With no names, runs `opencode`, `opencode-tui`, `visual-proof` in that order.
With names, runs only those features. Each feature appends to
`verify/steps.tsv` and `verify/assertions.log`, then runs `scripts/checks.mjs`
for structured assertions.

- `opencode`: installs the OpenCode V2 server board plugin into temp
  `HOME`/`XDG_CONFIG_HOME` (`<config>/plugins/omp-project-status.js` plus
  `<config>/lib/omp-project-status/{board.js,board-actions.js}`), re-runs
  install for idempotence, then `scripts/opencode-drive.mjs` loads the installed
  plugin with a fake V2 host (`ctx.tool.transform`/`ctx.command.transform`) and
  drives `project_status` upsert/list/update/delete, validation errors, command
  notify/stdout fallback, and missing/mismatched/matching `chief.json` gating
  against real board files plus a real-shaped
  `examples/chief-state-regression.example.json` fixture where `ended[]`/
  `nextTask` session ids must be denied. Uninstall runs twice with unrelated
  OpenCode plus omp/Pi sentinel files present. Details in
  `features/opencode-board.md`.
- `opencode-tui`: installs the separate OpenCode V2 TUI project-status sidebar
  plugin into temp `HOME`/`XDG_CONFIG_HOME` at
  `<config>/plugins/opencode-project-status/{tui.js,status.js,compose.js,compose-dialog.js,runtime.js,board.js}`,
  re-runs install for idempotence, then `scripts/opencode-tui-drive.mjs` loads
  the installed `tui.js` default plugin with a fake TUI host (real `ui.slot`
  placement validation, reactive `ui.router.current`, host sidebar visibility
  with the `<leader>b` sidebar toggle state machine plus an optional
  `ui.panel` stub that must stay unused, `ui.toast`, `ui.dialog.select/prompt`
  capture stubs mirroring real
  `{value,title}` option shape and `option.value` resolution,
  `client.session.prompt` capture stub plus a `client.session.generate` spy
  that must stay uncalled, `renderer.currentFocusedEditor` dialog editor,
  `ui.model.current`, `client.experimental.generate.text` suggestion stub,
  `keymap.layer`, real-shaped
  `context.theme` semantic tokens) and
  drives `sidebar.content`/`app` slot registration (no `session.panel`),
  auto-show on session routes, host `<leader>b` sidebar hide/show restoring
  the board, `<leader>d` board toggle restoring the board, `<leader>v` compose
  command (including with the host sidebar hidden; compose dialog prompt
  autosuggestions requesting the session model with row context and draft,
  ghost text at the cursor via the dialog tree or `app` overlay and modal
  keymap layer, Tab accept into the dialog editor, custom dialog word accept /
  Esc dismiss / space typing / Enter submit; row select/arg/prompt
  fallback with real `{value,title}` option shape, session.prompt payload with
  `delivery:"queue"`, board metadata.lastDispatch update, cancel/empty/
  unmatched-value warning/no-dialog error/non-session/session.prompt error/
  missing session.prompt), route/session changes, styled category-grouped rendering
  with header count (no divider line), distinct tone glyphs (`✓ ! ✗ ● ○`) and
  theme colors for representative rows, sequential `#<index> <name>`
  plain-weight item lines with no per-segment bold (bold only on white
  header/category headings), white base name segments and muted detail
  segments, two-column hanging indent, no per-row blank
  spacer, deleted/archived and operations-row exclusion, Apps/Homelab/Dev
  Tooling category order, strict line-width overflow guarantees at narrow
  widths with clause-boundary `…` truncation and `truncated` flags below 36
  columns while full block subjects are retained, `wrapMode: "none"` emitted
  text nodes, reactive narrow/wide re-wrap, missing-theme
  fallback without hardcoded colors, missing/malformed boards, and
  watcher/session refresh. Uninstall runs twice and verifies server
  plugin/helper, unrelated TUI plugin directory, and omp/Pi sentinels survive.
  Details in `features/opencode-project-status-tui.md`.
- `visual-proof`: renders `verify/sidebar-board-render.txt` from
  `scripts/render-sidebar-proof.mjs` (synthetic fixture at live pane widths 28
  and 34, showing legacy divider host re-wrap before against clean
  divider-free white header/heading/name and muted-detail truncated output
  after, plus the fake-host compose dialog hijack guard when driven), assembles
  `verify/summary.txt` from the real logs, captures
  `visual-proof/sidebar-board.png`, `visual-proof/verify-drive.png`,
  `visual-proof/hijack-guard.png` (the drive log with the content-burst/Enter
  guard journey), and `visual-proof/incoming-message.png` (compose keeps the
  draft and delivers the Moshi message after close) with
  `capture-proof terminal`, writes
  `visual-proof/index.md`, and checks PNG magic/size, content-width/no-divider/style
  limits, truncation/ellipsis, before/after markers, hijack guard, incoming
  message proof, and index.

## Evidence

Under `verification/artifacts/<run-id>/`:

- `verify/doctor.log` — environment and readiness checks.
- `verify/unit-tests.log` — `npm test` output (in `all`).
- `verify/steps.tsv` — timestamp, step name, exit code, exact command for every subprocess.
- `verify/assertions.log` — every PASS/FAIL assertion with a short detail.
- `verify/opencode-*.log`, `verify/opencode-installed-files.txt`, `verify/opencode-board-after-*.json` — installed OpenCode server plugin fake-host runs, gating (including real-shaped `chief.json` ended/nextTask denial), command output, uninstall, and board snapshots; `opencode-real-runtime.log` plus `opencode-real-runtime-server.log` record the isolated real OpenCode runtime attempt (sandbox localhost bind denial in this environment).
- `verify/opencode-tui-*.log`, `verify/opencode-tui-installed-files.txt`, `verify/opencode-tui-installed-status.js`, `verify/opencode-tui-installed-compose.js`, `verify/opencode-tui-installed-tui.js` — installed OpenCode TUI project-status sidebar plugin fake-TUI-host drive (slots, keymap toggle and compose, compose select/arg/prompt-fallback dispatch with `{value,title}` options plus compose dialog suggestions (session model request, cursor ghost overlay, Tab accept) and custom dialog journey (`COMPOSE_DIALOG_*`: relative ghost, Tab/word accept, Esc dismiss without closing, space hides ghost while keeping dialog textarea/static children mounted, textarea-only Enter send via `session.prompt`, `COMPOSE_DIALOG_HIJACK` where a simulated host `dialog.prompt.submit` dispatch plus a pushed Moshi dialog interrupt without sending/clearing and keep the draft, `COMPOSE_DIALOG_HIJACK_STACK` where old handlers stay inert after the host stacks a dialog on top, and `COMPOSE_DIALOG_HIJACK_ENTER` / `COMPOSE_DIALOG_HIJACK_OWNER_ENTER` where a focused-textarea content change with no keystroke is captured, stripped from the draft, its Enter is blocked with an info toast and no send, and the owner's next Enter sends only the owner draft, `COMPOSE_DIALOG_INCOMING_INIT` / `COMPOSE_DIALOG_INCOMING_ENTER` where the captured Moshi message opens in a separate prefilled `Incoming message` dialog after compose closes (focused at end, no suggestions) and Enter sends it as a plain user turn, `COMPOSE_DIALOG_INCOMING_ESC` where Esc cancels the incoming dialog with no send, `COMPOSE_DIALOG_INCOMING_QUEUE` where two bursts queue in order with duplicate dedupe, and `COMPOSE_DIALOG_INCOMING_BURST_DURING` where a burst during the incoming dialog queues for the next dialog without altering the current textarea), to `session.prompt({sessionID,text,delivery:"queue"})` (asserting `session.generate` stays uncalled) and board `metadata.lastDispatch` update, cancel/empty/unmatched-value warning/no-dialog error/non-session/session.prompt-error/missing-prompt behavior, sidebar host toggle off/on + board toggle off/on/auto-show, styled theme-aware white header/count and category headings with no divider line, tone glyphs/colors, sequential `#<index> <name>` white plain-weight item lines (no per-segment row bold), muted detail with hanging indent, bold header/category headings only, filtered/ordered category groups with hidden operations rows and no per-row blank spacer, width re-wrap without content loss, missing-theme fallback, missing/malformed boards, watcher/session refresh), install idempotence, and uninstall cleanup/idempotence.
- `verify/sidebar-board-render.txt` — synthetic-fixture sidebar board lines at
  live pane widths 28 (usable 26) and 34 (usable 32), before (legacy fixed
  42-column model with divider re-wrapped by host text nodes) and after
  (divider-free current model hard-wrapped with clause-boundary ellipsis,
  white header/headings/names and muted detail) from
  `buildPanelModel`/`statusLines`, plus the fake-host compose dialog hijack
  guard result when driven.
- `verify/summary.txt` — rendered source text assembled from the logs.
- `visual-proof/sidebar-board.png` — rendered terminal proof of the live
  width 28 and 34 sidebar board output before/after overflow handling.
- `visual-proof/hijack-guard.png` — rendered terminal proof of the fake-host
  compose dialog Moshi content-burst/Enter guard journey from
  `verify/opencode-tui-drive.log`.
- `visual-proof/incoming-message.png` — rendered terminal proof that compose
  keeps the owner draft and delivers the captured Moshi message in a separate
  prefilled `Incoming message` dialog after compose closes (Enter sends as a
  plain user turn, Esc cancels, queue order/dedupe and burst-during-incoming).
- `visual-proof/verify-drive.png` — rendered terminal proof of real output.
- `visual-proof/index.md` — file descriptions, capture commands, timestamps, limits.

Every check comes from the installed OpenCode server plugin loaded by the fake
V2 host, the installed OpenCode TUI sidebar board plugin loaded by the fake TUI host, or
the board file it wrote. The only simulated pieces are the OpenCode V2 server
host shim (`scripts/opencode-drive.mjs`) and the OpenCode V2 TUI host shim
(`scripts/opencode-tui-drive.mjs`, with `runtime.js` Node fallback primitives
when host `solid-js`/`@opentui/solid` modules are absent); neither host shim
makes network requests.

## Visual proof

`drive visual-proof` renders `verify/sidebar-board-render.txt` with
`scripts/render-sidebar-proof.mjs` (synthetic fixture at live widths 28 and 34,
before legacy host re-wrap and after clean truncated output), captures it to
`visual-proof/sidebar-board.png`, and captures
`verify/summary.txt` (real fake-host drive output, board JSON, gating logs,
install/uninstall logs, and the isolated real OpenCode attempt) to
`visual-proof/verify-drive.png` using
`~/.agents/pstack/enforce/capture-proof terminal`; it writes
`visual-proof/index.md` with exact capture commands, timestamps, sources, and
limits. The PNGs are terminal-style renders, not live OpenCode TUI
screenshots. Live OpenCode TUI runtime loading/rendering and
live `~/.config/opencode` apply are NOT VERIFIED here. The isolated real
OpenCode runtime attempt in this sandbox fails before serving with the exact
denial `Standalone server exited before reporting readiness` and
`ServeError (cause: Error: permission denied 127.0.0.1:0)` recorded in
`verify/opencode-real-runtime-server.log`.

## Cleanup

```sh
bash .agents/skills/verify-opencode-project-status/scripts/verify.sh cleanup
```

Removes only `${TMPDIR:-/tmp}/verify-opencode-project-status-<run-id>`; it
refuses a scratch path inside the repo. Artifacts under
`verification/artifacts/<run-id>/` are never removed. `all` runs cleanup even
when a feature fails.

## Helpers

- `.agents/skills/verify-opencode-project-status/scripts/verify.sh` — entry point: `doctor`, `drive [feature ...]`, `all`, `cleanup`.
- `.agents/skills/verify-opencode-project-status/scripts/opencode-drive.mjs` — fake OpenCode V2 server host shim: imports the installed plugin, registers through `ctx.tool.transform`/`ctx.command.transform`, and executes the tool/command with an isolated session id.
- `.agents/skills/verify-opencode-project-status/scripts/opencode-tui-drive.mjs` — fake OpenCode V2 TUI host shim: imports the installed TUI `tui.js` default plugin, validates real slot placement/context APIs, drives host `<leader>b` sidebar hide/show and session-route auto-show/`<leader>d` toggle, renders the `sidebar.content` contribution with host sidebar input, tests filtering/wrapping/project-block spacing/narrow-width re-wrap/empty/malformed/refresh, and runs compose with the sidebar hidden.
- `.agents/skills/verify-opencode-project-status/scripts/checks.mjs` — parses logs/snapshots and writes `PASS`/`FAIL` assertions for `opencode`, `opencode-tui`, `visual-proof`.
- `.agents/skills/verify-opencode-project-status/scripts/render-sidebar-proof.mjs` — renders the sidebar board model at live widths 28 and 34 from a synthetic fixture, showing legacy host re-wrap before and clean hard-wrapped/truncated output after, for visual proof.
- `examples/board.example.json` — synthetic canonical board used by the command drive and `npm run example`.
- `examples/chief-state-regression.example.json` — real-shaped `chief.json` with live `chief.sessionId` plus ended/nextTask/task-record session ids used by gating regression checks.
- `opencode/plugin.js`, `opencode/install.mjs` — OpenCode V2 server board plugin source and temp-target install/uninstall layout.
- `opencode/tui/{plugin.js,status.js,compose.js,compose-dialog.js,suggest.js,runtime.js}`, `opencode/install-tui.mjs` — separate OpenCode V2 TUI project-status sidebar-content plugin source and temp-target install/uninstall layout.
- Feature details live in `features/`: `opencode-board.md`, `opencode-project-status-tui.md`, `evidence-check.md`, with the map in `features/README.md`.

## Does not cover

- Real OpenCode server runtime loading of the installed board plugin and live `~/.config/opencode` apply: verification loads the installed plugin through a fake V2 host in temp HOME/`XDG_*` and attempts an isolated real `opencode run`; in this sandbox it fails at localhost bind with `ServeError (cause: Error: permission denied 127.0.0.1:0)` and stderr `Standalone server exited before reporting readiness`. Actual OpenCode server startup/plugin discovery and live Moshi `chief.json` gating remain owner host steps, NOT VERIFIED.
- Live OpenCode TUI runtime loading/render of the installed sidebar-content plugin, live compose prompt send, and live `~/.config/opencode` apply: verification loads the installed TUI plugin through a fake TUI host in temp HOME/`XDG_*` and exercises the real `sidebar.content`, `app` slot, reactive router, keymap, dialog, and session.prompt plugin-API contracts with capture stubs; it does not launch an interactive TUI. Host sidebar visibility and panel selection are in-memory, so host `<leader>b` hide/show and board auto-show behavior are verified through the reactive app-slot effect/route contract and fake host state machine rather than a live OpenCode window. Live TUI discovery, renderer layout, live TUI dialog rendering, live compose prompt send (verified by the owner after reinstall; still fake-host only in this repo), and owner host apply remain NOT VERIFIED here.
- Package-manager installation and network access.
- The omp extension, Pi migration CLI, and Chief pilot: those live in `nephilus/omp-project-status` and are not part of this repo.
- Concurrent-writer locking: the store is atomic replace but single-writer/last-write-wins by design.
