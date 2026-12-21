# Independent verifier report: board composer prompt send fix

Verdict: **PASS**

- Date: 2026-12-21T13:10:37Z
- Repo: `/home/donomarchym/Work/opencode-project-status`
- Branch: `fix/board-composer-prompt`
- Base: `origin/main` `3b52300` (`3b52300a8256d7e067f6a12f3e48cfde8e256412`)
- Verified HEAD: `871f628` (`871f62856982b14fdfe417be3e362f60a3ad3ae4`)
- Builder commits verified: `3fcf50f`, `c7c4663`, `871f628`
- Verifier role: fresh independent verifier; read-only except for this report commit; no live OpenCode/TUI started.

## Checklist

### 1. Diff scope and commit evidence: PASS

- `git diff --name-status origin/main..HEAD` touches only:
  - `opencode/tui/compose.js`
  - `test/opencode-tui-plugin.test.js`
  - docs: `README.md`, `.agents/skills/verify-opencode-project-status/{SKILL.md,features/README.md,features/opencode-project-status-tui.md}`
  - verify harness: `.agents/skills/verify-opencode-project-status/scripts/{checks.mjs,opencode-tui-drive.mjs,verify.sh}`
  - `verification/artifacts/20261221-board-composer-send/`
- Out-of-scope path count is `0`; no changes to `src/`, `opencode/plugin.js`, server/TUI install scripts, `opencode/tui/{plugin,status,runtime}.js`, or any host config.
- All three builder commits carry resolvable `Evidence:` lines; strict evidence check passed pre-report.

### 2. Code review, `opencode/tui/compose.js`: PASS

- Send path is exactly `await context.client.session.prompt({ sessionID, text: prompt, delivery: "queue" })`.
- Composed text is `const prompt = buildComposePrompt(row, text)`.
- `session.generate` is not called anywhere in `opencode/tui/compose.js` (grep for `.generate` / `generate(` returned no matches).
- Missing `context.client.session.prompt`: error toast `The session prompt API is unavailable.` (`Compose failed`), returns `{ ok: false, reason: "no-prompt-api" }`, board unchanged, no send, no `generate` fallback.
- `session.prompt` rejection: error toast with error message, returns `{ ok: false, reason: "prompt-api-error" }`, board unchanged.
- Success: writes `metadata.lastDispatch = { at: now, sessionID }` via `writeBoard`, preserving all other row fields, other metadata keys, and other rows (existing base behavior also updates row `updatedAt` and board `updatedAt`).
- Cancel, empty input, non-session route, unmatched select value, no-dialog, unknown arg, and prompt-fallback paths are unchanged except the pre-existing failure reason renaming.

### 3. Tests, `test/opencode-tui-plugin.test.js`: PASS

- `npm test` -> exit `0`; `tests 47`, `pass 47`, `fail 0`, `cancelled 0`, `skipped 0`, `todo 0`.
- Fake TUI host stubs `client.session.prompt` and keeps a `client.session.generate` spy; assertions check exact `{ sessionID, text, delivery: "queue" }` payloads, including `buildComposePrompt(row, input)`.
- Added/updated coverage asserts `session.generate` is never called across select/arg/fallback/cancel/empty/unmatched/no-dialog/non-session/error/missing-prompt paths.
- `session.prompt` rejection test asserts error toast, reason `prompt-api-error`, and unchanged board.
- Missing `session.prompt` test asserts error toast `The session prompt API is unavailable.`, reason `no-prompt-api`, no send, no `generate` fallback, and unchanged board.
- Independent failing repro: cloned repo to `/tmp/ops-verify-failing-repro` at `3fcf50f` (test-only commit, old `compose.js` still uses `session.generate`) and ran `node --test test/opencode-tui-plugin.test.js` -> exit `1`, `tests 16`, `pass 10`, `fail 6`, including the new `session.prompt` regression test. Temporary clone removed.

### 4. Verification harness and repo gates: PASS

- `VERIFY_RUN_ID=20261221-board-composer-send-verify bash .agents/skills/verify-opencode-project-status/scripts/verify.sh all` -> exit `0`; `ASSERTIONS: 125 passed, 0 failed` (opencode `59`, opencode-tui `29`, visual `4`, plus doctor and step checks); scratch `/tmp/verify-opencode-project-status-20261221-board-composer-send-verify` removed by cleanup. Fresh-run artifacts were inspected, then removed so the only committed change here is this report.
- Fresh-run key assertions passed: `opencode-tui.compose.select.dispatch`, `arg.dispatch`, `cancel.empty`, `unmatched.warning`, `nodialog.error`, `nosession`, `error.unchanged`, `nopromptapi.error`, `prompt.fallback`.
- Fresh drive log records `COMPOSE_SEND_API method=session.prompt delivery=queue generateCalls=0` and `COMPOSE_SELECT_JSON` with `sessionPromptCalls` payload `{sessionID, text, delivery:"queue"}` and `generateCalls: []`.
- `bash /home/donomarchym/.agents/skills/chief-dispatch/scripts/check-repo-ready.sh . --ship` -> exit `0`, `READY: . (ship mode)`.
- `node enforce/evidence-check.mjs commits --repo . --range origin/main..HEAD --strict` -> exit `0`, `evidence OK` (pre-report; re-run after report commit below).

### 5. Evidence artifacts and NOT VERIFIED accuracy: PASS

- `verification/artifacts/20261221-board-composer-send/report.md` exists and matches the diff and observed commands.
- `verify/` contains doctor, unit tests, steps, assertions, drive logs, board snapshots, installed copies; assertions log reports 125 passed, 0 failed.
- `verify/summary.txt` contains the real prompt-send output (`COMPOSE_SEND_API method=session.prompt delivery=queue generateCalls=0`, `COMPOSE_SELECT_JSON` with `sessionPromptCalls` and empty `generateCalls`).
- `visual-proof/verify-drive.png` exists, `1,399,494` bytes, PNG magic `89504e470d0a1a0a`; `visual-proof/index.md` records capture command, timestamp, source, and limits.
- NOT VERIFIED list is accurate: live TUI dialog/render, live compose send, live `~/.config/opencode` host install/apply, and isolated real OpenCode runtime (sandbox localhost bind denial) remain unverified; fake hosts in temp HOME/XDG only.

## Commands and results

| Command | Exit | Result |
| --- | --- | --- |
| `npm test` | 0 | 47 tests, 47 pass, 0 fail |
| `node --test test/opencode-tui-plugin.test.js` at `3fcf50f` in temp clone | 1 | 16 tests, 10 pass, 6 fail (failing repro confirmed) |
| `VERIFY_RUN_ID=20261221-board-composer-send-verify bash .agents/skills/verify-opencode-project-status/scripts/verify.sh all` | 0 | 125 assertions passed, 0 failed; scratch cleaned |
| `bash /home/donomarchym/.agents/skills/chief-dispatch/scripts/check-repo-ready.sh . --ship` | 0 | `READY: . (ship mode)` |
| `node enforce/evidence-check.mjs commits --repo . --range origin/main..HEAD --strict` (pre-report) | 0 | `evidence OK` |
| `git diff --name-status origin/main..HEAD` scope filter | 0 | `OUT_OF_SCOPE_COUNT=0` |
| PNG check via Node `fs.readFileSync` | 0 | `bytes=1399494 magic=89504e470d0a1a0a` |

## Denials, skipped items, blockers

- Sandbox denial: the `file` utility exited 1 with `Landlock initialisation failed (Operation not permitted)`; PNG type/size/magic was verified with Node `fs.readFileSync` instead. No impact on the verdict.
- Skipped: live OpenCode TUI dialog/render, live compose prompt send, `~/.config/opencode` host install/apply, and live real OpenCode runtime (sandbox localhost bind denial), all outside this repo's verify scope and listed NOT VERIFIED. No blockers.
