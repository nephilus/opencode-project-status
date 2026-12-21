# opencode-project-status board composer report

Run ID: `20261221-board-composer`
Date: 2026-12-21
Repo: `nephilus/opencode-project-status`
Branch: `feat/board-composer` (base `origin/main` `5dc0acc`)

## Goal and finish condition

Give the Moshi Chief a separate keyboard-driven composer for the project status
board so inputs do not fight the main TUI composer: select a visible board row,
type in the plugin's own dialog, submit, send the row context plus input to the
active session for inference, and update that row on dispatch. Smallest change:
a new `opencode/tui/compose.js` module wired as a second global keymap command
in `opencode/tui/plugin.js`, with fake-host tests, installer layout, README and
verification-skill coverage, committed logs and visual proof.

## Probe and static analysis

Read-only static analysis of the installed OpenCode `v2.5.1` binary
(`/usr/lib/opencode/opencode`) confirmed the existing `opencode.btw` TUI plugin
uses the public plugin API: `ui.slot({append:"app", ...})`,
`keymap.layer(...)`, `ui.dialog.prompt({title, placeholder})`,
`ui.dialog.show/set/clear`, `ui.toast.show`, `ui.router.current()`, and
`client.session.generate({sessionID, prompt})`. The binary's dialog surface also
implements `ui.dialog.select({title, placeholder, options, current, search,
actions})`, resolving to the selected option's `value` (or `undefined` on
cancel), and `ui.dialog.prompt` resolving to the typed string (or `undefined`).
No live OpenCode/TUI process was started and `~/.config/opencode` was not read
or written.

## What changed

- `opencode/tui/compose.js` adds the global command
  `opencode-project-status.compose` (title `Compose from project status`, group
  `Project`, palette `true`, bind `<leader>v`; `<leader>d` is the existing panel
  toggle and `<leader>p` is the host media binding in v2.5.1 defaults).
- Row selection: `run(arg)` accepts a row id (`#2`/`2`) or unique subject
  prefix; with no argument it calls `ui.dialog.select` over visible rows, and
  falls back to a validated `ui.dialog.prompt({title:"Project row id", ...})`
  when select is unavailable.
- Compose input: opens the plugin's own
  `ui.dialog.prompt({title: rowSubject, placeholder:"What do you want to do
  with this project?"})`. On submit it builds
  `${subject}\nStatus: ${status}\n${description}\n\n${input}` and calls
  `client.session.generate({sessionID, prompt})` on
  `ui.router.current().sessionID`.
- Dispatch marker: on generate success it re-reads the board and writes only
  `metadata.lastDispatch = { at, sessionID }` on the chosen row through
  `writeBoard` (atomic `0600` write); subject, status, description, owner,
  other metadata keys, and other rows are preserved. Success toast includes the
  row id.
- Safety paths: cancel/empty input shows an info toast and sends nothing;
  non-session route shows a warning toast and opens no dialog or generate call;
  generate error shows an error toast and leaves the board byte-identical;
  unknown row selector shows a warning toast and sends nothing.
- `opencode/install-tui.mjs` installs/uninstalls `compose.js` and rewrites its
  `../../src/board.js` import to `./board.js` alongside `status.js`.
- `test/opencode-tui-plugin.test.js` fake TUI host now provides configurable
  `ui.dialog.prompt`, `ui.dialog.select`, and `client.session.generate` capture
  stubs, with tests for registration, select path, arg path, prompt fallback,
  cancel/empty, non-session, and generate error. Installer tests cover the new
  file layout and import rewrite.
- `README.md`, `.agents/skills/verify-opencode-project-status/SKILL.md`,
  `features/opencode-project-status-tui.md`, and `features/README.md` document
  the keybind, flow, board write, cancel/error behavior, and compose journey.
- Verification scripts `opencode-tui-drive.mjs`, `checks.mjs`, and `verify.sh`
  drive and assert the compose journey, installed layout, and import rewrite.

## Verification results

### Unit tests

Command: `npm test`

Result: `43` tests, `43` passed, `0` failed (`verify/unit-tests.log`).

### Project-local verification skill

Command:

```sh
VERIFY_RUN_ID=20261221-board-composer \
  bash .agents/skills/verify-opencode-project-status/scripts/verify.sh all
```

Result: exit `0`, `ASSERTIONS: 122 passed, 0 failed` (`doctor 32`,
`opencode 59`, `opencode-tui 26`, `visual 4`, unit-test step 1). Scratch
`/tmp/verify-opencode-project-status-20261221-board-composer` was removed by
cleanup.

Compose assertions in `verify/assertions.log`:

- `opencode-tui.compose.command`
- `opencode-tui.compose.select.dispatch`
- `opencode-tui.compose.arg.dispatch`
- `opencode-tui.compose.cancel.empty`
- `opencode-tui.compose.nosession`
- `opencode-tui.compose.error.unchanged`
- `opencode-tui.compose.prompt.fallback`

Logs and fixtures are under `verify/` (`opencode-tui-drive.log`,
`opencode-tui-install.log`, `opencode-tui-installed-compose.js`,
`opencode-tui-installed-modes.txt`, `opencode-tui-installed-files.txt`,
`assertions.log`, `steps.tsv`, `summary.txt`, `unit-tests.log`, and the board
snapshots).

### Visual proof

- `visual-proof/verify-drive.png` — terminal-style render of
  `verify/summary.txt` from the real fake-host run (`1,370,033` bytes, PNG
  magic `89504e470d0a1a0a`).
- `visual-proof/index.md` — capture command, timestamp, source logs, limits.

### Repo gates

- `node enforce/evidence-check.mjs commits --repo . --range origin/main..HEAD --strict`
- `check-repo-ready.sh . --ship`

## NOT VERIFIED

- Live OpenCode TUI runtime rendering of this plugin, live TUI `dialog.select`
  and `dialog.prompt` rendering, and live `client.session.generate` against a
  real provider/session: the plugin was exercised through the fake OpenCode V2
  TUI host with capture stubs in temp HOME/XDG only. No live OpenCode/TUI
  process was started and no real provider was called.
- Live host install/apply in `~/.config/opencode`: not touched; owner host step.
- The isolated real OpenCode server runtime attempt still fails in this sandbox
  at localhost bind denial (`ServeError (cause: Error: permission denied
  127.0.0.1:0)`, stderr `Standalone server exited before reporting readiness`)
  recorded under `verify/opencode-real-runtime-server.log`; live server runtime
  loading remains NOT VERIFIED.
- Independent verification: pending fresh verifier; `verifier-report.md` not
  written by the builder.

## Scope and safety

- Only files in this repository on branch `feat/board-composer` were edited.
- No writes to `~/.config/opencode`, `~/.agents`, `~/.moshi`, or
  `~/.local/state`; verification used temp HOME/XDG/scratch directories only.
- No secrets in code or tests; no network or real provider call.
