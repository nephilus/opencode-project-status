# feat(opencode): split OpenCode project status plugin into its own repo

## Finish condition
`nephilus/opencode-project-status` contains the OpenCode-only server plugin (`project_status` tool + `/project-status` command, Chief-session gated), the TUI right-pane panel plugin, this repo's own `board.js`/`board-actions.js` copies, install/install-tui scripts, ported tests, pstack scaffolding, and its own `verify-opencode-project-status` skill with committed report, logs, and visual proof.

## Why
`omp-project-status` mixed the omp extension/Pi migration with OpenCode server and TUI surfaces. Splitting gives the OpenCode integration its own independently maintained repo, versioned board helper copy, tests, and verification skill while keeping live installed file names unchanged.

## What changed
- `opencode/plugin.js` (tool/command/Chief gating), `opencode/tui/*` (panel), `opencode/install.mjs` and `opencode/install-tui.mjs` copied from `omp-project-status@47e76b6`; live-compatible install paths kept.
- Own `src/board.js` and `src/board-actions.js`; `defaultBoardPath` also reads an existing `$MOSHI_STATE_DIR/omp-project-status/board.json` before the XDG/default path.
- Ported `board.test.js` + five OpenCode test files (37 tests), strict evidence scaffolding (`enforce/evidence-check.mjs`, `.pstack/evidence.yml`, workflow, PR template), `README.md`, `package.json`, `LICENSE`.
- Added `.agents/skills/verify-opencode-project-status/` (SKILL.md, feature map, `verify.sh`, `checks.mjs`, fake server/TUI host drives).
- Committed report/logs/visual proof under `verification/artifacts/20261221-opencode-project-status-initial/`.

## Scope
OpenCode-only split. Does not touch `/home/donomarchym/Work/omp-project-status`, live `~/.config/opencode`, board/chief state, or host config; does not merge. The omp repo will strip `opencode/` in its own unit.

## Tradeoffs
Kept legacy plugin id `omp-project-status` and installed paths (`plugins/omp-project-status.js`, `lib/omp-project-status/*`, `plugins/opencode-project-status/*`) so the live host install refreshes without renames; documented in README. `gh` is unauthenticated in nono, so branch is pushed with git and the PR is opened by the Chief.

## Blast Radius
Only the new repo. Live host files are unchanged until explicitly reinstalled; install/uninstall remain temp-target only and refuse foreign/modified files. No shared imports from `omp-project-status`.

## Verification
- Evidence: artifact: `verification/artifacts/20261221-opencode-project-status-initial/report.md` — builder report, path mapping, test/verify summaries, NOT VERIFIED limits
- Evidence: command: `npm test` — 37 tests, 37 passed, 0 failed
- Evidence: command: `bash .agents/skills/verify-opencode-project-status/scripts/verify.sh all` — exit 0, 114 passed, 0 failed
- Evidence: command: `node enforce/evidence-check.mjs commits --repo . --range main..HEAD --strict` — evidence OK

## Visual proof
- visual: `verification/artifacts/20261221-opencode-project-status-initial/visual-proof/verify-drive.png` — terminal-style render of fake-host verification logs (captured 2026-12-21 via capture-proof terminal); limits: headless fake hosts, live OpenCode TUI screenshot NOT VERIFIED (`Standalone server exited before reporting readiness`, `ServeError (cause: Error: permission denied 127.0.0.1:0)`)

## Independent verifier
- agent/session: pending fresh independent verifier dispatched by Chief (builder did not write verifier-report.md)
- verdict: pending fresh independent verifier

## Deferrals
Live OpenCode server/TUI runtime loading, live TUI screenshot, live `~/.config/opencode` apply, remote PR CI, and the fresh independent verifier pass are owner/Chief steps; recorded NOT VERIFIED in the report.
