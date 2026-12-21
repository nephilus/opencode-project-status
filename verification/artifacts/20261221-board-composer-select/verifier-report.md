# Independent verifier report: board composer select fix

Verdict: **PASS**

- Date: 2026-12-21T12:50:27Z
- Repo: `/home/donomarchym/Work/opencode-project-status`
- Branch: `fix/board-composer-select`
- Base: `origin/main` `5f1fdd6`
- Builder commits verified: `a682ed6`, `452be0b`, `243489d`
- Verifier role: fresh, read-only except for this report commit; no live OpenCode/TUI started.

## Checklist

### 1. Diff scope and commit evidence: PASS

- `git diff --name-status origin/main..HEAD`
  - Touches `opencode/tui/compose.js`, `test/opencode-tui-plugin.test.js`, docs (`README.md`, `.agents/skills/verify-opencode-project-status/{SKILL.md,features/README.md,features/opencode-project-status-tui.md}`), verify harness (`scripts/checks.mjs`, `scripts/opencode-tui-drive.mjs`), and `verification/artifacts/20261221-board-composer-select/`.
  - No changes to `src/`, server plugin, or install scripts.
- Commit `Evidence:` lines present on all three builder commits and resolve via the strict evidence checker (pre-report run below).

### 2. Code review, `opencode/tui/compose.js`: PASS

- `dialog.select` options are exactly `{ value: String(row.id), title: rowLabel(row) }` (no `label` property).
- Resolved select result is matched by row id or `matchRowSelector`; object results read `value`, then `id`, `title`, `label`.
- `undefined` select result returns `cancelled`, producing the info toast `Compose cancelled.` and no prompt/send.
- Unknown/unmatched select value (including `99`, `""`, and `{ value: undefined }`) produces a warning toast naming the value (`Selected project row value ... does not match any row.`), with no prompt or send.
- Neither `dialog.select` nor `dialog.prompt` produces the error toast `The TUI host does not offer a dialog selection prompt.` and reason `no-dialog`.
- Validated `dialog.prompt` row-id fallback preserved, including cancel behavior.
- Successful send calls `client.session.generate({ sessionID, prompt })` and writes only `metadata.lastDispatch` (plus the existing `updatedAt` behavior from base) through `writeBoard`, preserving row fields, other metadata, and other rows.
- Note: select `null` is also treated as cancel, matching the pre-existing cancel guard; the real host contract returns `undefined` on cancel, so this does not affect the live failure path.

### 3. Tests: PASS

- `npm test` -> exit `0`; `tests 45`, `pass 45`, `fail 0`, `skipped 0`.
- Fake host enforces the real select shape: options must carry non-empty string `title`, resolves `option.value`, returns `undefined` on cancel, and can omit `dialog.prompt`.
- Regression confirmation: in a temporary copy of `HEAD` with only `opencode/tui/compose.js` replaced by `origin/main`'s old `{ value, label }` version, `node --test test/opencode-tui-plugin.test.js` exited `1` with `AssertionError: dialog.select option must have a string title like the real host`.
- Unmatched-value warning and no-dialog error toast assertions exist in unit tests (`TUI compose warns with the unmatched select value instead of silently cancelling`, `TUI compose errors when the host offers neither dialog.select nor dialog.prompt`).

### 4. Verification harness and repo gates: PASS

- `VERIFY_RUN_ID=20261221-board-composer-select-verify bash .agents/skills/verify-opencode-project-status/scripts/verify.sh all` -> exit `0`; `ASSERTIONS: 124 passed, 0 failed` (doctor 32, opencode 59, opencode-tui 28, visual 4, plus step checks). Scratch cleaned by the run; the temporary fresh-run artifact directory was removed after recording results so the commit contains only this report.
- Key fresh-run assertions passed: `opencode-tui.compose.select.dispatch` (options `{value,title}`), `opencode-tui.compose.cancel.empty`, `opencode-tui.compose.unmatched.warning`, `opencode-tui.compose.nodialog.error`, install layout/modes/import rewrite, visual capture.
- `bash /home/donomarchym/.agents/skills/chief-dispatch/scripts/check-repo-ready.sh . --ship` -> exit `0`, `READY: . (ship mode)`.
- `node enforce/evidence-check.mjs commits --repo . --range origin/main..HEAD --strict` -> exit `0`, `evidence OK` (run before this report commit).

### 5. Evidence artifacts and NOT VERIFIED accuracy: PASS

- `verification/artifacts/20261221-board-composer-select/report.md` exists and matches the diff.
- `verification/artifacts/20261221-board-composer-select/verify/` contains doctor, unit tests, steps, assertions, drive logs, board snapshots, installed copies.
- `verification/artifacts/20261221-board-composer-select/visual-proof/verify-drive.png` exists, `1,383,100` bytes, PNG magic `89504e470d0a1a0a`; `index.md` records capture command, timestamp, source, and limits.
- NOT VERIFIED list is accurate: live TUI dialog/render, live `session.generate`, live `~/.config/opencode` apply, and isolated real OpenCode runtime (sandbox localhost bind denial) remain unverified; fake hosts were used in temp HOME/XDG only.

## Commands and results

| Command | Exit | Result |
| --- | --- | --- |
| `npm test` | 0 | 45 tests, 45 pass, 0 fail |
| `VERIFY_RUN_ID=20261221-board-composer-select-verify bash .agents/skills/verify-opencode-project-status/scripts/verify.sh all` | 0 | 124 assertions passed, 0 failed; scratch cleaned |
| `bash /home/donomarchym/.agents/skills/chief-dispatch/scripts/check-repo-ready.sh . --ship` | 0 | `READY: . (ship mode)` |
| `node enforce/evidence-check.mjs commits --repo . --range origin/main..HEAD --strict` (pre-report) | 0 | `evidence OK` |
| temp-copy old `{value,label}` compose against HEAD tests | 1 | regression test fails on missing option `title` as expected |

## Denials, skipped items, blockers

- Sandbox denial: the `file` utility exited 1 with `Landlock initialisation failed (Operation not permitted)`; PNG type/magic was verified with Node `fs.readFileSync` instead. No impact on the verdict.
- Skipped: live OpenCode TUI/TUI-dialog/session.generate and host install apply, by scope and NOT VERIFIED list. No blockers.
