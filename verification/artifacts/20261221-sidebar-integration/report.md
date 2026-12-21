# Sidebar integration report: project status board in default right sidebar

Run ID: `20261221-sidebar-integration`
Date: 2026-12-21
Repo: `~/Work/opencode-project-status`
Branch: `feat/sidebar-integration` (local only, no push, no PR)
Base: `origin/main` at `c7eef88cb33c1b4a602e1cdca750f9030d935716`

## Goal

Make the OpenCode TUI project status board part of the host's default right
side pane so toggling it off and on works. Previously the plugin claimed a
custom `session.panel`; pressing the host `<leader>b`
(`session.sidebar.toggle`) while it was open closed the panel but left the host
sidebar state in `auto`, and subsequent `<leader>b` presses toggled the host
sidebar visibility without ever reopening the plugin panel. The project board
was effectively gone until the route changed or the plugin's own `<leader>d`
was pressed.

## Design choice

Register the board with the host's `sidebar.content` slot (`append:
"sidebar.content"`, input `{ sessionID }`) instead of `session.panel`. The host
renders `sidebar.content` inside its default right sidebar
(`bi` / `width = Rp = 42`), so the host `<leader>b` hide/show toggle now hides
and restores the board with the rest of the sidebar content.

The plugin owns a single reactive `collapsed` signal:

- `opencode-project-status.toggle` (`<leader>d`, palette title "Toggle project
  status board") flips `collapsed`; the board renders no lines while collapsed
  and renders again on the next press. It never opens or closes a host panel.
- The `app` slot effect resets `collapsed` to `false` on session routes, so
  entering or changing sessions auto-shows the board.
- The compose flow (`<leader>v`) is unchanged and stays a global keymap layer,
  independent of sidebar visibility or board collapsed state.
- The old `session.panel` claim, `PANEL_NAME`, `ui.panel.open/close` calls, and
  auto-open panel effect are removed. `toggleProjectStatusBoard` is exported
  for embedding/tests with `toggleProjectStatusPanel` kept as an alias.
- Width uses the optional render `width` (embedding/tests) and otherwise the
  host sidebar default 42 (`DEFAULT_PANEL_WIDTH` in `status.js`); all board
  model, palette, wrapping, theme, watcher, and refresh code is reused.

## Host evidence

Verified directly in `/usr/lib/opencode/opencode` (274,344,112 bytes):

- `184451378` `function bi(s)`: host default sidebar component.
- `184452033` `path:"sidebar.content"` and `184452165`
  `path:"sidebar.footer"`: slot mounts with `input(){return {sessionID:s.sessionID}}`.
- `183864515` `var Rp=42`: host sidebar width is 42 columns.
- `173367926` `"session.sidebar.toggle":c("<leader>b","Toggle sidebar")`: host
  keybinding default.
- `184458956` `function rl(s)`: session layout right-pane state machine.
- `184460389` `Ce = ...`: returns `"panel"` when a plugin panel is open for the
  session, `"sidebar"` when the host sidebar is shown, `"terminal"` for the
  terminal pane, otherwise none.
- `184460501` `pt = ...`: `session.sidebar.toggle` updates
  `Ae.session = {...Ae.session, sidebar: Ke ? "hide" : "auto"}` and when
  `!Ke && ve()` calls `y.close()` (closes the plugin panel). With a panel open,
  `Ce()` is `"panel"`, so `Ke` is false: the first `<leader>b` closes the panel
  and sets sidebar `auto`; later presses toggle sidebar `hide`/`auto` and can
  never reopen the plugin panel. This is the bug the owner saw.
- `184143161` config path `["session","sidebar"]` default `"auto"`, values
  `["hide","auto"]`.
- `183877700` plugin `ui.panel` API (`open`/`close`/`current` only) and
  `183879087` plugin `ui.slot` API: plugin claims accept one placement key and
  can append to `sidebar.content`, but the plugin UI object exposes no sidebar
  visibility/config setter. The host slot resolver (`W2` at `171209745`)
  resolves `sidebar.content` against the mounted `bi` path.

## Alternatives rejected

1. **Keep `session.panel` and make `<leader>d` the only control.** Rejected:
   `<leader>b` is the host's default sidebar toggle and still closes the panel
   on its first press and toggles host sidebar state afterward, leaving no
   plugin event or API path to reopen the panel. The owner's dead state would
   remain.
2. **Toggle host sidebar state from the plugin's `<leader>d`.** Rejected: the
   plugin context has no sidebar visibility or config setter (`ui.panel`,
   `ui.slot`, `keymap`, `router`, `dialog`, `toast`, `tabs`, `model` only), and
   writing `cli.json` directly from a plugin is not a supported contract.
3. **Append to `sidebar.footer` instead of `sidebar.content`.** Rejected:
   `sidebar.footer` is for compact footer items (location, getting-started);
   the multi-line board belongs in the sidebar content stack with
   `sidebar.context` / `sidebar.mcp` / `sidebar.todo`.

## Before / after

Before (`origin/main` `c7eef88`): plugin claimed `session.panel` and
auto-opened it on session routes. The new drive run against the old installed
plugin fails at the missing `sidebar.content` slot claim
(`verify/root-cause-ab.log`, `old_drive_exit=1`,
`SLOTS append=app,append=session.panel`). Under the host state machine, a
`<leader>b` press while the panel was open closed the panel and following
presses only hid/showed the host sidebar, never restoring the board.

After (`feat/sidebar-integration`): the drive log shows the board in the
default sidebar content path and the toggle sequence working:

```
SLOTS append=app,append=sidebar.content
AUTO_OPEN_HOME=[]
SIDEBAR_AUTO_SHOW header="Project status · 9" session=verify-session-1
HOST_SIDEBAR_OFF=hidden
HOST_SIDEBAR_ON=restored
TOGGLE_CLOSE=closed
TOGGLE_OPEN=open
ROUTE_SIDEBAR_SESSION=verify-session-2
COMPOSE_WITH_SIDEBAR_HIDDEN=true
DRIVE_OK
```

`HOST_SIDEBAR_OFF/ON` models the host `<leader>b` hide/show of the default
sidebar; the board returns after showing the sidebar again.
`TOGGLE_CLOSE/OPEN` verifies `<leader>d` hides and restores just the board.
`ROUTE_SIDEBAR_SESSION` verifies route-change auto-show after a toggle-off.
`COMPOSE_WITH_SIDEBAR_HIDDEN` verifies compose still dispatches with the sidebar
hidden.

## Changes

- `opencode/tui/plugin.js` — append to `sidebar.content` with reactive
  `{sessionID}` input; plugin-owned collapsed signal toggled by `<leader>d`;
  app-slot route effect resets collapsed on session routes; no `session.panel`
  or `ui.panel` calls; exported `toggleProjectStatusBoard` (plus
  `toggleProjectStatusPanel` alias).
- `test/opencode-tui-plugin.test.js` — fake host models sidebar visibility and
  host `<leader>b` toggling (an open panel closes/restores sidebar; otherwise
  visibility flips); covers sidebar slot registration, host sidebar hide/show
  restoring the board, `<leader>d` off/on, route auto-show, rendering,
  refresh, theme, and compose tests updated to the sidebar path.
- `.agents/skills/verify-opencode-project-status/scripts/opencode-tui-drive.mjs`
  — models host sidebar visibility/toggle, checks no `ui.panel.open` calls,
  renders `sidebar.content`, asserts host off/on and `<leader>d` off/on,
  route auto-show, and compose with sidebar hidden.
- `.agents/skills/verify-opencode-project-status/scripts/checks.mjs` — asserts
  `sidebar.content` registration, no `session.panel`, host toggle restoration,
  board toggle restoration, route auto-show, compose with sidebar hidden, and
  installed `tui.js` source claims `sidebar.content` with no `ui.panel.open`.
- `.agents/skills/verify-opencode-project-status/scripts/verify.sh` — saves
  installed `tui.js` for the source check and updates visual-proof description.
- `README.md`, `.agents/skills/verify-opencode-project-status/SKILL.md`,
  `features/README.md`, `features/opencode-project-status-tui.md` — document
  the sidebar integration, host evidence, and updated drive/checks behavior.

## Verification

Run from the repository root:

- `npm test` — 59 tests passed, 0 failed, exit 0.
- `VERIFY_RUN_ID=20261221-sidebar-integration bash .agents/skills/verify-opencode-project-status/scripts/verify.sh all`
  — exit 0, `ASSERTIONS: 130 passed, 0 failed`; doctor, unit tests, opencode,
  opencode-tui, visual-proof, and cleanup all passed. Scratch removed.
- A/B log: `verification/artifacts/20261221-sidebar-integration/verify/root-cause-ab.log`
  — new drive against old plugin fails (`old_drive_exit=1`,
  `missing undefined slot claim` / old `append=session.panel`); new plugin
  passes with the sidebar toggle sequence above.
- Full logs and assertions: `verification/artifacts/20261221-sidebar-integration/verify/`.
- Visual proof: `verification/artifacts/20261221-sidebar-integration/visual-proof/verify-drive.png`
  and `index.md` (captured 2026-12-21T16:18:43Z via `capture-proof terminal`
  from `verify/summary.txt`).

## Skipped / blockers

- Live host `~/.config/opencode` reinstall/apply was not run (scope forbids
  editing host config; sandbox denies it). The owner should reinstall the TUI
  plugin and verify live behavior.
- Live interactive OpenCode TUI loading/rendering and live compose send remain
  NOT VERIFIED here; verification uses the fake TUI host with real installed
  files and host-contract shims.
- The isolated real OpenCode runtime attempt still hits the sandbox localhost
  bind denial (`ServeError (cause: Error: permission denied 127.0.0.1:0)`),
  recorded in `verify/opencode-real-runtime-server.log`.
- No push, no PR, and no nono profile changes, per scope.

## Decisions needed

None for this unit. Live host verification after the owner reinstalls the TUI
plugin is the only remaining host step.
