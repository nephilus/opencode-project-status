# Independent verifier report - board composer (20261221-board-composer)

Verdict: **PASS**

Verified branch `feat/board-composer` against `origin/main` `5dc0acc` at builder
HEAD `4cadf37` (`d74edd1`, `4cadf37`). Goal: a separate keyboard-driven composer
for the project status board, independent of the main TUI composer, using
`ui.dialog.prompt`/`ui.dialog.select` and `client.session.generate`, with the
chosen row updated on success.

## Checklist

1. **Diff scope and commit evidence - PASS**
   - `git diff --name-status origin/main..HEAD` touches only:
     `.agents/skills/verify-opencode-project-status/{SKILL.md,features/README.md,features/opencode-project-status-tui.md,scripts/checks.mjs,scripts/opencode-tui-drive.mjs,scripts/verify.sh}`,
     `README.md`, `opencode/install-tui.mjs`, `opencode/tui/compose.js` (new),
     `opencode/tui/plugin.js`, `test/opencode-tui-install.test.js`,
     `test/opencode-tui-plugin.test.js`, and
     `verification/artifacts/20261221-board-composer/**`.
   - No host config, no `src/`, no `package.json`, no other repos. Working tree
     clean before verification; fresh harness artifacts removed after the run.
   - Both builder commits carry resolvable `Evidence:` lines; strict check
     exited 0.

2. **Code review (`opencode/tui/compose.js`, `opencode/tui/plugin.js`) - PASS**
   - `opencode-project-status.compose` registered through `keymap.layer` with
     title `Compose from project status`, group `Project`, `palette: true`,
     `bind: "<leader>v"`, distinct from toggle `<leader>d`.
   - Row selection resolves argument by row id (`#2`/`2`) or unique
     case-insensitive subject prefix; otherwise `ui.dialog.select` over visible
     rows; falls back to validated `ui.dialog.prompt({title: "Project row id"})`
     when select is absent. Archived/deleted rows excluded through
     `isDisplayableRow`.
   - Input dialog is the plugin's own `ui.dialog.prompt` with row subject as
     `title` (compact subject) and placeholder
     `What do you want to do with this project?`.
   - Prompt built as `${subject}\nStatus: ${status}\n${description}\n\n${input}`
     and sent via `client.session.generate({sessionID, prompt})` on
     `ui.router.current().sessionID`.
   - Cancel/empty input shows an info toast and never calls generate.
   - Non-session route shows a warning toast before any board/dialog/send.
   - Generate error shows an error toast and returns before any board write;
     board stays byte-identical.
   - Success re-reads the board and writes `metadata.lastDispatch = {at, sessionID}`
     through `writeBoard` (atomic `0600`), preserving subject, status,
     description, owner, other metadata keys, and every other row. Observation:
     the selected row's and board's `updatedAt` advance to the dispatch time per
     the existing board-write convention; no content field changes.
   - No secrets, no provider/network call, zero new dependencies (package.json
     unchanged).

3. **Tests (`test/opencode-tui-plugin.test.js`, install tests) - PASS**
   - Command: `npm test` -> exit 0, tests 43, pass 43, fail 0
     (Node v26.13.1).
   - Fake TUI host stubs `ui.dialog.prompt`, `ui.dialog.select`,
     `client.session.generate`; tests assert registration, select dispatch,
     arg dispatch, prompt fallback, cancel/empty info toasts, non-session
     warning, generate error with unchanged board, and metadata preservation.
   - Installer tests assert `compose.js` is installed, its board import is
     rewritten to `./board.js`, and uninstall removes/absent-reports it.

4. **Install (`opencode/install-tui.mjs`) - PASS**
   - Installs/uninstalls `compose.js` and rewrites its `../../src/board.js`
     import to `./board.js` using the shared `rewriteBoardImport` helper.
   - Harness install idempotence and uninstall idempotence steps exited 0;
     installed file list includes `./plugins/opencode-project-status/compose.js`
     (and status/runtime/board/tui), while server plugin/helper, unrelated TUI
     plugin, and omp/Pi sentinels survive.
   - Fresh run assertions: `opencode-tui.install.layout`,
     `opencode-tui.install.idempotent`, `opencode-tui.uninstall.clean`,
     `opencode-tui.uninstall.idempotent` all PASS.

5. **Verify skill and docs - PASS**
   - `verify.sh drive opencode-tui` drives compose select/arg/prompt-fallback,
     cancel/empty, non-session, generate-error, keybind metadata, and board
     update; `checks.mjs` asserts 7 compose checks plus install layout/import
     rewrite.
   - `README.md` and feature docs document keybind `<leader>v`, palette title,
     row selection, separate prompt, prompt payload, `metadata.lastDispatch`
     board write, cancel/empty, non-session, and generate error.
   - Command:
     `VERIFY_RUN_ID=20261221-board-composer-verify-run bash .agents/skills/verify-opencode-project-status/scripts/verify.sh all`
     -> exit 0, `ASSERTIONS: 122 passed, 0 failed` (doctor 32, opencode 59,
     opencode-tui 26, visual 4). `opencode-real-runtime` step exit 1 is the
     documented sandbox localhost bind denial, asserted as NOT VERIFIED.
   - `node enforce/evidence-check.mjs commits --repo . --range origin/main..HEAD --strict`
     -> `evidence OK`, exit 0.
   - `bash /home/donomarchym/.agents/skills/chief-dispatch/scripts/check-repo-ready.sh . --ship`
     -> `READY: . (ship mode)`, exit 0.

6. **Evidence artifacts and NOT VERIFIED honesty - PASS**
   - `verification/artifacts/20261221-board-composer/report.md` exists and
     matches committed `verify/` logs and assertions.
   - `visual-proof/index.md` documents capture command, timestamp, source, and
     limits; `visual-proof/verify-drive.png` exists (1,370,033 bytes, PNG magic
     `89 50 4e 47 0d 0a 1a 0a`), rendered from `verify/summary.txt` (444 lines)
     containing the real fake-host compose drive output (`COMPOSE_*`, `DRIVE_OK`).
   - Builder report's NOT VERIFIED list (live TUI dialog rendering, live
     `client.session.generate`/provider session, live `~/.config/opencode`
     install/apply, real OpenCode server runtime) is accurate and honest; all
     verification used temp HOME/XDG scratch and fake-host stubs.

## Skipped items and blockers

- None blocking.
- Skipped by design and documented as NOT VERIFIED: live OpenCode TUI process,
  live dialog rendering, live `session.generate` against a real provider, and
  owner-host `~/.config/opencode` apply. No live OpenCode/TUI was started and no
  host state was written.
- Tool note: `file(1)` failed in this sandbox with a Landlock initialization
  error; PNG verification used `od`/stat and the visual proof image instead.

## Safety

- Read-only except this report. No host config writes, no live OpenCode/TUI,
  no nono profile changes. The fresh verification run wrote scratch and a
  temporary untracked artifact directory, both removed before commit.
