# Independent verifier report — opencode-project-status initial split

Goal: independently verify that `nephilus/opencode-project-status`, branch
`feat/initial-split`, is a self-contained OpenCode-only split from
`nephilus/omp-project-status` with passing tests, project verification skill,
committed evidence, and correct Chief-session gating.

- Verified HEAD: `a67d38a383b861dee9dead8a486f7ecdec1385d1` (`feat/initial-split`)
- Base: `0f63cbd30554b027841015110092ed4d5503c9cf` (`main`)
- Remote check: `git ls-remote origin refs/heads/feat/initial-split refs/heads/main`
  matches both SHAs above.
- Verifier: fresh independent verifier, did not write the change.
- Method: fresh worktree `/var/tmp/ops-verify` on branch `verify/initial-split`
  at `a67d38a`; main checkout untouched.

## Checklist results

### 1. Repo contents and isolation — PASS

Commands:

```sh
git diff main..HEAD --stat
git ls-tree -r --name-only HEAD
grep -rnE "from ['\"]\.\.|require\(['\"]\.\.|omp-project-status|/home/" \
  --include='*.js' --include='*.mjs' --include='*.json' --include='*.md' \
  src opencode test examples README.md package.json .agents
```

Observed: 82 files changed, 10142 insertions. `src/board.js` and
`src/board-actions.js` exist; `opencode/plugin.js` imports
`../src/board-actions.js`; `opencode/tui/status.js` imports
`../../src/board.js`; `opencode/install.mjs` and `opencode/install-tui.mjs`
import `../src/board.js`. No import escapes the repo or points at
`omp-project-status`. References to `omp-project-status` are documented
compatibility names (plugin id `omp-project-status`, installed paths
`plugins/omp-project-status.js`, `lib/omp-project-status/*`, and config dir
name). No `/home/` path in `src/` or `opencode/` (also checked by doctor).
Comparison against source `47e76b6` shows `opencode/plugin.js`,
`opencode/install.mjs`, `opencode/install-tui.mjs`, `opencode/tui/*`,
`src/board-actions.js`, and `examples/board.example.json` are identical to
source; `src/board.js` adds only the documented `MOSHI_STATE_DIR` existing-board
lookup in `defaultBoardPath`.

### 2. Unit tests — PASS

Command: `npm test`

Observed: `tests 37`, `pass 37`, `fail 0`, `cancelled 0`, `skipped 0`,
`todo 0` (node v26.13.1). No skipped or todo tests in `test/`.

### 3. Project verify skill — PASS

Command (own run id, in worktree):

```sh
VERIFY_RUN_ID=20261221-verify-initial \
  bash .agents/skills/verify-opencode-project-status/scripts/verify.sh all
```

Observed: exit `0`; `ASSERTIONS: 114 passed, 0 failed` (doctor 31, opencode 59,
opencode-tui 19, visual 4, unit-test step 1). Scratch
`/tmp/verify-opencode-project-status-20261221-verify-initial` removed by
cleanup. Generated artifacts under
`verification/artifacts/20261221-verify-initial/` were left uncommitted and
removed; only this report is committed.

### 4. Doctor and SKILL sections — PASS

Commands:

```sh
bash .agents/skills/verify-opencode-project-status/scripts/verify.sh doctor
grep -n '^## ' .agents/skills/verify-opencode-project-status/SKILL.md
```

Observed: doctor `failed=0`; all required files, executable
`enforce/evidence-check.mjs`, `.pstack/evidence.yml strict: true`, workflow
wiring, no personal path in `src/` or `opencode/`, scratch outside repo.
SKILL.md has `## Launch`, `## Doctor`, `## Drive`, `## Evidence`, `## Visual
proof`, `## Cleanup`, `## Helpers`, `## Does not cover`.

### 5. Committed evidence — PASS (with note)

Commands:

```sh
node enforce/evidence-check.mjs commits --repo . --range main..HEAD --strict
node -e "check PNG magic/size"
cat verification/artifacts/20261221-opencode-project-status-initial/visual-proof/index.md
```

Observed: `evidence OK` (exit 0) before the report commit; re-run after this
commit also passes. `report.md` exists and records source/base state and new
repo contents, path mapping, verification results, and NOT VERIFIED items
(before/after is expressed as source reference plus new-repo contents and the
install path mapping table rather than a dedicated heading).
`visual-proof/verify-drive.png` is 1,090,957 bytes (<= 2 MB), PNG magic
`89504e470d0a1a0a`, and `visual-proof/index.md` names
`verify-drive.png` with capture command, timestamp, source, and limits.

### 6. Repo ready and ship gates — PASS

Commands:

```sh
~/.agents/skills/chief-dispatch/scripts/check-repo-ready.sh /var/tmp/ops-verify
~/.agents/skills/chief-dispatch/scripts/check-repo-ready.sh /var/tmp/ops-verify --ship
```

Observed before the report commit: `READY: /var/tmp/ops-verify (ready mode)`,
exit 0; `READY: /var/tmp/ops-verify (ship mode)`, exit 0 with branch
`verify/initial-split`, 1 commit ahead of main, strict evidence resolved,
committed verification artifacts present. Re-run after this commit passes with
2 commits ahead of main.

### 7. Chief gating, read-only panel, install safety — PASS

- `opencode/plugin.js` `readChiefSessionIds` reads only explicit live Chief
  fields: top-level `chiefSessionId`, `chiefSessionID`, `sessionId`,
  `sessionID`, `session_id`, `session`, and nested
  `chief.{sessionId,sessionID,session_id,session}`. It never scans `ended[]`,
  `nextTask`, or task records.
- `examples/chief-state-regression.example.json` is real-shaped with live
  `chief.sessionId` plus ended/nextTask/task-record session ids, including
  `ses_d694fc52cffesvImA5F7sV5KnX`. Test `opencode Chief-session gating trusts
  only explicit live Chief fields, not ended/nextTask/task session ids` asserts
  `readChiefSessionIds` returns only the live chief id, denies those non-chief
  ids for tool list/upsert/delete and command, leaves board and `chief.json`
  unchanged, and allows the live chief id.
- TUI panel is read-only: `opencode/tui/status.js` imports only
  `resolveBoardPath` and `readBoard` and watches with `fs.watch`; no write,
  rename, unlink, or mkdir calls in `opencode/tui/`.
- Installers refuse differing/foreign files before writing
  (`Refusing to replace existing file with different content`) and refuse
  symlink/non-regular targets; uninstall checks content match for every file
  before removing any (`Refusing to remove modified or foreign file`) and only
  removes empty own directories. Tests cover refusal and content-match
  behavior for both server and TUI installers.

### 8. NOT VERIFIED disclosure — PASS

`report.md` and `pr-body.md` both state NOT VERIFIED items: live OpenCode
server runtime plugin loading, live OpenCode TUI runtime loading/rendering and
screenshot, live `~/.config/opencode` apply, and (in the report) remote PR CI.
Neither hides these limits.

## NOT VERIFIED

- Live OpenCode server runtime loading of the installed board plugin and live
  `~/.config/opencode` apply. The isolated real runtime attempt failed in this
  sandbox before serving with
  `Error: Standalone server exited before reporting readiness` and
  `ServeError (cause: Error: permission denied 127.0.0.1:0)`. Verification used
  the fake OpenCode V2 server host in temp HOME/XDG.
- Live OpenCode TUI runtime loading/rendering of the installed panel plugin
  and live TUI screenshots. Verification used the fake TUI host in temp
  HOME/XDG; the shipped PNG is a terminal render of fake-host logs, not an
  interactive OpenCode TUI screenshot.
- Remote PR CI and PR open/merge: not run; do not push.

## Remaining fixes for Chief

- Update the `## Independent verifier` section in `pr-body.md` from pending to
  this verdict (PASS, verifier-report path, commit SHA), then re-run
  `node enforce/evidence-check.mjs pr --repo . --body pr-body.md`. Currently
  that command fails only with `FAIL: verifier verdict is not pass: pending
  fresh independent verifier`.
- Fast-forward `feat/initial-split` on origin to include this report-only
  commit, and drop the now-redundant `pr-body-draft.md` if desired.

VERDICT: PASS
