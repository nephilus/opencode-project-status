# OpenCode TUI project-status panel (`opencode-project-status`)

`opencode/tui/{plugin.js,status.js,runtime.js}` is a read-only OpenCode V2
**TUI** plugin that shows ongoing project rows from the shared board in the
right session pane. `opencode/install-tui.mjs` installs it as its own
directory, separate from the server board plugin (`opencode/plugin.js` +
`opencode/install.mjs`, `omp-project-status`), and this feature drives the
installed copy through a fake TUI host in isolated temp HOME/XDG state.

## Sub-features

- `opencode-tui.board.filter` — read-only board data through the canonical
  resolver (`boardPath` option for tests/embedding, then
  `OMP_PROJECT_STATUS_BOARD`, then config `boardPath` under
  `$XDG_CONFIG_HOME/omp-project-status/config.json` or
  `~/.config/omp-project-status/config.json`, then an existing
  `$MOSHI_STATE_DIR/omp-project-status/board.json`, then default
  `$XDG_STATE_HOME/omp-project-status/board.json` or
  `~/.local/state/omp-project-status/board.json`). Rows with status
  `deleted`/`archived` (case-insensitive, trimmed) or metadata
  `deleted: true`/`archived: true` are omitted; all other rows (`pending`,
  `active`, `blocked`, custom ongoing statuses) remain in board order.
- `opencode-tui.render` — visually distinct header `Project status · N`
  (visible project count) in bold accent with a width-matched `─` divider in
  the theme border color and one blank line, then visible rows in board order
  using the row `subject`, with one blank line between each project block (no
  leading/trailing blank beyond the header/divider separator and no trailing
  spaces on any line). Each block starts with a shape-distinct tone glyph and
  space (`✗` error, `!` warning, `✓` success, `●` active, `○` neutral),
  followed by inline `Name: detail` with the name before the first colon bold
  in `text.base` and detail in `text.muted`; continuation lines carry a
  two-column hanging indent aligned under the name (`  detail`). Tones are
  deterministic by priority error > warning > success > active > neutral.
  Subject whitespace and embedded newlines/tabs collapse to single spaces; each
  subject word-wraps at word boundaries to the panel content width (`width - 2`
  columns padding, minimum sane content width 4 columns) with two columns
  reserved for glyph/indent, preserving every word with no `…` truncation. Only
  a single unbreakable token wider than the content width is split into
  width-sized chunks. Width changes are read reactively and re-wrap. Missing,
  empty, and deleted-only boards render header count 0, divider, and
  `No active rows.`; malformed JSON/schema/rows render header count 0, divider,
  `Project status unavailable` + `Board file is malformed.`; invalid config
  renders `Project status unavailable` + `Board config is invalid.` Messages
  and details wrap and never throw.
- `opencode-tui.refresh` — watches the resolved board directory with `fs.watch`
  for create/change/rename/delete with a non-resetting debounce and an unref'd
  250 ms poll fallback that discovers missing parent directories. The panel
  effect also reads reactive `panel.sessionID`, so a session/route change
  re-reads the board even with no file event. Component cleanup stops the
  watcher.
- `opencode-tui.runtime` — inside OpenCode, `solid-js` and
  `@opentui/solid/jsx-runtime` resolve to the host runtime modules.
  `runtime.js` provides a minimal compatible signal/effect/JSX subset only when
  those host modules are unavailable in plain Node (unit tests and the fake TUI
  host drive); the plugin still calls the real host slot, keymap, router, and
  panel APIs.
- `opencode-tui.slots` — setup registers the `session.panel` contribution
  `opencode-project-status.board` and an `app` slot effect that auto-opens the
  panel on session routes; a global keymap layer command
  `opencode-project-status.toggle` (palette title "Toggle project status
  panel", bind `<leader>d`) closes/reopens it, and non-session routes show an
  info toast. Another plugin's panel name renders nothing.
- `opencode-tui.install` / `uninstall` — `opencode/install-tui.mjs` requires an
  explicit `--target-home` or `--config-dir`; `--target-home` resolves
  `$XDG_CONFIG_HOME/opencode` when set, else `<target-home>/.config/opencode`.
  It writes `plugins/opencode-project-status/{board.js,status.js,runtime.js,tui.js}`
  atomically as `0600` files in a `0700` directory and rewrites `status.js`'s
  source import from `../../src/board.js` to `./board.js`. Reinstall reports
  `unchanged`; foreign/modified files are refused. Uninstall removes only
  matching own files and empty directories it leaves, reports `absent` on
  rerun, and leaves server plugin/helper files, unrelated plugin directories,
  and omp/Pi sentinel files untouched.

## How to get to it (user POV)

```sh
node opencode/install-tui.mjs install --target-home <temp-home>
# or: node opencode/install-tui.mjs install --config-dir <opencode-config-dir>
```

Start OpenCode; in a session, the `Project status` panel auto-opens in the
right pane for the active session and shows each ongoing board row as a
word-wrapped block with blank lines between projects. Press `<leader>d`
(default leader `ctrl+x`) or run **Project status: Toggle project status
panel** from the command palette to close/reopen it. The board is read from the
shared path resolution above; point `OMP_PROJECT_STATUS_BOARD` or the shared
config at the board file. Uninstall with
`node opencode/install-tui.mjs uninstall --target-home <temp-home>` (or
`--config-dir`).

## Driving it with the fake OpenCode V2 TUI host

Preconditions: `verify.sh doctor` exit 0. Run
`bash .agents/skills/verify-opencode-project-status/scripts/verify.sh drive opencode-tui`.

The driver uses `<scratch>/opencode-tui/{home,config,state}` with temp `HOME`,
`XDG_CONFIG_HOME`, `XDG_STATE_HOME`, and `OMP_PROJECT_STATUS_BOARD`. It seeds
server plugin/helper and unrelated TUI plugin sentinels plus omp/Pi sentinels,
then:

1. Runs `opencode/install-tui.mjs install --target-home <temp-home>` twice
   (created then unchanged), saving installed files in
   `verify/opencode-tui-installed-files.txt`.
2. Runs `scripts/opencode-tui-drive.mjs`, which imports the installed
   `.../plugins/opencode-project-status/tui.js` default plugin and builds a
   fake TUI host matching the real API surface (`ui.slot` placement validation,
   reactive `ui.router.current`, `ui.panel.open/close/current` session-route
   semantics, `ui.toast.show`, `keymap.layer`, real-shaped `context.theme`
   semantic tokens). It verifies slot registration (`append=app`,
   `append=session.panel`), keymap command, no auto-open on home, auto-open on
   session route, toggle close/open, auto-open on route change, styled
   board-order rendering with theme token assertions on real JSX props,
   deleted/archived exclusion, newline/tab collapse, word wrapping with blank
   project-block separators, narrow-width re-wrap with hanging indent and
   content preservation, reactive width change back to wide, no trailing
   spaces, missing-theme fallback (same text/bold hierarchy, no hardcoded
   colors), non-matching panel name rendering nothing, missing/malformed
   boards, reactive board file refresh (watcher), and session-change refresh
   (watcher disabled), writing board fixtures with the installed `board.js`.
3. Runs `opencode/install-tui.mjs uninstall` twice; checks remove matching
   files/dir only, leave server plugin/helper + unrelated plugin + omp/Pi
   sentinels intact, and report `absent` on rerun.

`checks.mjs opencode-tui` asserts step exits, layout/modes/import rewrite,
install/idempotence, drive output (registration, auto-open/toggle/route,
styled header/divider/tone/name/detail JSX props and theme colors, filtered/
ordered wrapped blocks with blank separators and hanging indent, width re-wrap
without content loss, missing-theme fallback, empty/malformed, watcher/session
refresh, board modes), and uninstall cleanup/idempotence.

## Gotchas

- The TUI installer is deliberately separate from `opencode/install.mjs`; do
  not install TUI files into the server plugin's `lib/omp-project-status` or
  overwrite `plugins/omp-project-status.js`. Uninstall leaves server files
  untouched.
- Never run either installer against real `~/.config/opencode`; tests and
  drives use temp HOME/XDG targets only.
- The fake TUI host exercises the real documented V2 TUI plugin contract
  (`@opencode/plugin/tui` slot/keymap/router/panel context) but is not a live
  OpenCode TUI process. `runtime.js` uses the Node fallback only because
  `solid-js`/`@opentui/solid` host modules are absent outside OpenCode.
- Live OpenCode TUI runtime loading/render of this plugin and live
  `~/.config/opencode` apply are owner host steps and **NOT VERIFIED** in this
  sandbox. The `drive opencode` real-runtime attempt records the sandbox
  localhost bind denial (`permission denied 127.0.0.1:0`, stderr `Standalone
  server exited before reporting readiness`); the TUI drive is fake-host +
  install/uninstall evidence only.
