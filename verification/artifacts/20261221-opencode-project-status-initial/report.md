# opencode-project-status initial split report

Run ID: `20261221-opencode-project-status-initial`
Date: 2026-12-21
Repo: `nephilus/opencode-project-status`
Branch: `feat/initial-split` (base `main` bootstrap)
Source reference: `nephilus/omp-project-status` at `47e76b6` (read-only; not modified)

## Goal and finish condition

Create the new OpenCode-only repository `nephilus/opencode-project-status` split
from `nephilus/omp-project-status`: the OpenCode V2 server plugin
(`project_status` tool and `/project-status` command, Chief-session gated by
read-only `$MOSHI_STATE_DIR/chief.json` session id match), the OpenCode V2 TUI
right-pane panel plugin and installer, this repo's own copy of `board.js` and
`board-actions.js` (no import from `omp-project-status`), ported OpenCode and
board tests, pstack scaffolding (strict evidence, workflow, PR template,
LICENSE, package.json, README), a complete project-local verification skill
with feature map and fake-host drives, committed report/logs/visual proof, and
a PR draft for the Chief to open and dispatch to a fresh verifier.

## What is in the repo

- `opencode/plugin.js` — OpenCode V2 server plugin exporting
  `{ id: "omp-project-status", setup(ctx) }`. Registers tool `project_status`
  (`list`/`upsert`/`delete`) and command `/project-status`. Chief gating reads
  only explicit live Chief fields from `chief.json`; missing/mismatched/
  malformed or ended/nextTask/task-record session ids are silent no-ops.
- `opencode/install.mjs` — explicit-target install/uninstall into
  `<config>/plugins/omp-project-status.js` plus
  `<config>/lib/omp-project-status/{board.js,board-actions.js}`; rewrites the
  plugin import, is idempotent, refuses differing/foreign files.
- `opencode/tui/{plugin.js,status.js,runtime.js}` — read-only OpenCode V2 TUI
  panel plugin (`id: opencode-project-status`), `session.panel` contribution
  `opencode-project-status.board`, `app` slot route auto-open, keymap
  `opencode-project-status.toggle` bound to `<leader>d`, theme-aware styled
  header/divider/glyph/name/detail rendering, deleted/archived filtering,
  word-wrapping with hanging indent and blank project blocks, missing-theme
  fallback, reactive width/file/session refresh, safe empty/malformed views.
- `opencode/install-tui.mjs` — explicit-target install/uninstall into
  `<config>/plugins/opencode-project-status/{board.js,status.js,runtime.js,tui.js}`;
  rewrites the `status.js` import to `./board.js`, keeps `0600` files in `0700`
  dirs, is idempotent, refuses foreign/modified files, leaves server files and
  unrelated dirs untouched.
- `src/board.js` and `src/board-actions.js` — this repo's independently
  versioned copies of the board store and action layer. `defaultBoardPath` also
  reads an existing `$MOSHI_STATE_DIR/omp-project-status/board.json` before
  falling back to `$XDG_STATE_HOME/omp-project-status/board.json` or
  `~/.local/state/omp-project-status/board.json`, preserving compatibility with
  both Moshi state and existing boards.
- `test/` — ported `board.test.js`, `opencode-plugin.test.js`,
  `opencode-install.test.js`, `opencode-tui-status.test.js`,
  `opencode-tui-plugin.test.js`, `opencode-tui-install.test.js`; added one
  `MOSHI_STATE_DIR` compatibility test in `board.test.js`.
- `examples/board.example.json`, `examples/chief-state-regression.example.json`
  — synthetic board and real-shaped `chief.json` fixture (live `chief.sessionId`
  plus `ended[]`/`nextTask`/task-record session ids).
- `.pstack/evidence.yml` (`strict: true`), `enforce/evidence-check.mjs` (0755),
  `.github/workflows/evidence.yml`, `.github/pull_request_template.md`,
  `LICENSE`, `.gitignore`, `package.json` (`name: opencode-project-status`),
  `README.md`.
- `.agents/skills/verify-opencode-project-status/` — `SKILL.md` with
  Launch/Doctor/Drive/Evidence/Visual proof/Cleanup/Helpers/Does not cover;
  feature map (`features/README.md`, `opencode-board.md`,
  `opencode-project-status-tui.md`, `evidence-check.md`); helpers
  `scripts/verify.sh`, `scripts/checks.mjs`, `scripts/opencode-drive.mjs`,
  `scripts/opencode-tui-drive.mjs`.

## Live-install path mapping (no host rename)

Installed file names and paths are kept identical to the live host install so
`~/.config/opencode` can be refreshed without renaming:

| Repo source | Installed path under `<config>/opencode/` |
| --- | --- |
| `opencode/plugin.js` (import rewritten) | `plugins/omp-project-status.js` |
| `src/board.js` | `lib/omp-project-status/board.js` |
| `src/board-actions.js` | `lib/omp-project-status/board-actions.js` |
| `opencode/tui/plugin.js` | `plugins/opencode-project-status/tui.js` |
| `opencode/tui/status.js` (import rewritten to `./board.js`) | `plugins/opencode-project-status/status.js` |
| `opencode/tui/runtime.js` | `plugins/opencode-project-status/runtime.js` |
| `src/board.js` | `plugins/opencode-project-status/board.js` |

The legacy plugin id `omp-project-status` and the legacy installed filenames
are documented in `README.md` as retained for live host compatibility. The TUI
plugin id remains `opencode-project-status`.

## Verification results

### Unit tests

Command:

```sh
npm test
```

Result: `37` tests, `37` passed, `0` failed (`node --test test/*.test.js`).
Full output: `verify/unit-tests.log`.

### Project-local verification skill

Command:

```sh
VERIFY_RUN_ID=20261221-opencode-project-status-initial \
  bash .agents/skills/verify-opencode-project-status/scripts/verify.sh all
```

Result: exit `0`, `ASSERTIONS: 114 passed, 0 failed` (`doctor 31`, `opencode 59`,
`opencode-tui 19`, `visual 4`, unit-test step 1). Scratch
`/tmp/verify-opencode-project-status-20261221-opencode-project-status-initial`
was removed by cleanup. Logs: `verify/assertions.log`, `verify/steps.tsv`,
`verify/doctor.log`, `verify/opencode-*.log`, `verify/opencode-tui-*.log`,
`verify/summary.txt`, `verify/opencode-board-after-*.json`,
`verify/opencode-installed-files.txt`, `verify/opencode-tui-installed-files.txt`.

### Visual proof

- `visual-proof/verify-drive.png` — terminal-style render of
  `verify/summary.txt` via
  `~/.agents/pstack/enforce/capture-proof terminal` (1,090,957 bytes, PNG magic
  `89504e470d0a1a0a`).
- `visual-proof/index.md` — capture command, timestamp, source logs, limits.

## NOT VERIFIED

- Live OpenCode server runtime loading of the installed board plugin and live
  `~/.config/opencode` apply. The isolated real runtime attempt failed in the
  sandbox before serving with the exact denial:
  `Error: Standalone server exited before reporting readiness` on stderr and
  `ServeError (cause: Error: permission denied 127.0.0.1:0)` in
  `verify/opencode-real-runtime-server.log`. The plugin was exercised through
  the fake OpenCode V2 server host in temp HOME/XDG only.
- Live OpenCode TUI runtime loading/rendering of the installed panel plugin,
  live TUI screenshots, and live `~/.config/opencode` apply. The TUI plugin was
  exercised through the fake OpenCode V2 TUI host in temp HOME/XDG only; the
  shipped visual proof is terminal output from the verification harness, not an
  interactive OpenCode TUI screenshot. Real TUI drive: NOT VERIFIED.
- Independent verification: pending fresh verifier dispatched by the Chief.
  The builder did not write `verifier-report.md`.
- Remote push/PR CI and opening the PR itself: `gh` is unauthenticated in this
  sandbox (`HTTP 401: Requires authentication`), so the branch is pushed with
  git and the PR body draft is committed at `pr-body-draft.md`.

## Scope and isolation

- `/home/donomarchym/Work/omp-project-status` was not modified.
- Nothing under `~/.config/opencode`, `~/.pi`, `~/.local/state`, or other host
  state was modified; verification used temp HOME/XDG/scratch only.
- No live board or `chief.json` state was read or written.
