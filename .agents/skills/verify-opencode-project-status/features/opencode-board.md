# OpenCode board plugin (`project_status` / `/project-status`)

`opencode/plugin.js` is a zero-dependency OpenCode V2 plugin for the standing
project status board. `opencode/install.mjs` copies it and this repo's own
`src/board.js` / `src/board-actions.js` helper into a target OpenCode config
directory, and this feature drives the installed copy through a fake OpenCode
V2 host in isolated temp HOME/XDG state.

## Sub-features

- `opencode.register` — installed plugin's default export has id
  `omp-project-status` (legacy id kept for live host compatibility); setup
  registers tool `project_status` through `ctx.tool.transform` with the shared
  input schema and `options.codemode: false`, and command `project-status`
  through `ctx.command.transform`.
- `opencode.tool.list` — missing board returns readable empty board text and
  details (`boardPath`, rows, count, updatedAt, nextId).
- `opencode.tool.upsert.create` / `update` / `delete` — `Created row.`,
  `Updated row.` preserving owner/metadata/`nextId`, `Deleted row.`, atomic
  `0600` file in `0700` newly created parent.
- `opencode.tool.validation` — unknown action, missing/blank subject, delete
  missing row, invalid board JSON, and invalid row fail closed with explicit
  errors and leave the board file unmutated.
- `opencode.command.notify` / `fallback` — command calls `ctx.ui.notify(text,
  "info")` when `ctx.ui.notify` exists, otherwise writes the board to stdout;
  both return the formatted board text.
- `opencode.gating` — matching live Chief session id in
  `$MOSHI_STATE_DIR/chief.json` (`chief.sessionId` or supported explicit live
  aliases/top-level fallbacks) allows tool/command; missing or mismatched
  `chief.json` is a silent no-op (`{ content: "" }` / `""`, no notify, no board
  write) and `chief.json` stays unchanged. Real-shaped `chief.json` session ids
  under `ended[]`, `nextTask`, and task records are denied for list/upsert/
  delete/command and leave the board and `chief.json` unchanged.
- `opencode.install` / `uninstall` — idempotent install into the live-compatible
  layout `<config>/plugins/omp-project-status.js` plus
  `<config>/lib/omp-project-status/{board-actions.js,board.js}`; second run
  reports `unchanged`; uninstall removes only matching files and empty helper
  dirs, reports `absent` on rerun, and leaves unrelated OpenCode files plus omp
  and Pi sentinel files untouched.

## How to get to it (user POV)

Install into an OpenCode config directory with an explicit target:

```sh
node opencode/install.mjs install --target-home <temp-home>
```

OpenCode loads `~/.config/opencode/plugins/omp-project-status.js` (or
`$XDG_CONFIG_HOME/opencode/plugins/...`) at host startup. In a Chief session
(matching `$MOSHI_STATE_DIR/chief.json`, else
`~/.local/state/moshi/chief.json`), the agent can call `project_status` and the
owner can run `/project-status`. The board resolves through `boardPath` option,
`OMP_PROJECT_STATUS_BOARD`, config `boardPath`, then an existing
`$MOSHI_STATE_DIR/omp-project-status/board.json` or
`$XDG_STATE_HOME/omp-project-status/board.json` /
`~/.local/state/omp-project-status/board.json`. Uninstall with
`node opencode/install.mjs uninstall --target-home <temp-home>`.

## Driving it with the fake OpenCode V2 host

Preconditions: `verify.sh doctor` exit 0. Run
`bash .agents/skills/verify-opencode-project-status/scripts/verify.sh drive opencode`.

The driver uses `<scratch>/opencode/{home,config,state}` with temp `HOME`,
`XDG_CONFIG_HOME`, `XDG_STATE_HOME`, `MOSHI_STATE_DIR`, and
`OMP_PROJECT_STATUS_BOARD`. It runs:

1. `install --target-home <temp-home>` twice (created then unchanged), saving the
   installed file list in `verify/opencode-installed-files.txt`.
2. `scripts/opencode-drive.mjs tool '<json>'` for upsert, list, update, delete,
   validation errors, and gating missing/mismatched plus the real-shaped
   `examples/chief-state-regression.example.json` fixture where only
   `chief.sessionId` is live and `ended[]`/`nextTask` session ids (including the
   shadow session `ses_d694fc52cffesvImA5F7sV5KnX`) must be denied. The driver
   imports the installed plugin file, builds a fake V2 `ctx` with
   `tool.transform` and `command.transform`, calls `plugin.setup(ctx)`, and
   invokes the registered tool with `{ sessionID }`. Board snapshots are copied
   to `verify/opencode-board-after-{upsert,update,delete}.json`.
3. `scripts/opencode-drive.mjs command [--ui-notify]` against
   `examples/board.example.json` copied to scratch for notify and stdout-fallback
   output.
4. If `opencode` is on PATH, runs an isolated `opencode run "reply with ok"`
   with temp HOME/XDG and captures `verify/opencode-real-runtime.log` plus
   OpenCode's own `verify/opencode-real-runtime-server.log`. In this sandbox the
   server fails to bind localhost (`ServeError (cause: Error: permission denied
   127.0.0.1:0)`, stderr `Standalone server exited before reporting readiness`),
   recorded as NOT VERIFIED for live server plugin loading rather than a plugin
   failure.
5. Uninstall twice with an unrelated OpenCode plugin/lib file present, then
   checks verify only installed files were removed and sentinels survived.

`checks.mjs opencode` asserts step exits, registration, installed layout,
idempotence, tool output text/details, canonical board snapshots, file/parent
modes, clean board directory (no temp files), command notify/fallback, all
validation errors with unmutated invalid files, gating no-ops including
real-shaped `ended[]`/`nextTask` denial, read-only `chief.json`, the
real-runtime attempt log, and uninstall cleanup/idempotence with omp/Pi
sentinels intact.

## Gotchas

- The installed plugin layout uses a relative import from
  `<config>/plugins/omp-project-status.js` to
  `../lib/omp-project-status/board-actions.js`; the install script rewrites the
  source import and verifies the rewrite succeeds. Helper files are exact copies
  of `src/board.js` and `src/board-actions.js`.
- Install/uninstall refuse to act without an explicit `--target-home` or
  `--config-dir`; never run them against real `~/.config/opencode` from tests.
- The fake host only exercises the V2 plugin contract (default object with
  `id` + `setup`, `tool.transform`, `command.transform`, tool result
  `{ content, details }`). The isolated real OpenCode server attempt is logged
  with its sandbox localhost bind denial; real OpenCode server runtime plugin
  loading and live host apply remain owner host steps, NOT VERIFIED here.
- `chief.json` is read-only from this repo; gating reads only explicit live
  Chief fields: top-level `chiefSessionId`/`chiefSessionID`/`sessionId`/
  `sessionID`/`session_id`/`session` and nested
  `chief.{sessionId,sessionID,session_id,session}`. It never scans `ended[]`,
  `nextTask`, or arbitrary nested task records for session ids.
