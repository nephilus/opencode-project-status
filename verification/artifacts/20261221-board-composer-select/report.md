# Board composer select fix report

Run ID: `20261221-board-composer-select`
Date: 2026-12-21
Repo: `nephilus/opencode-project-status`
Branch: `fix/board-composer-select` (base `origin/main` `5f1fdd6`)

## Goal and finish condition

Fix the live `<leader>v` compose failure that showed "Compose cancelled." in
the installed OpenCode TUI plugin. Smallest change: make the row selector use
the real host contract (`dialog.select` options carry `title`, options display
their `title`, and the host resolves the picked option's `value`), and make
cancel, unmatched-value, and missing-dialog paths diagnose themselves.

## Root cause and reproduction

Read-only inspection of the installed OpenCode `v2.5.1` binary confirmed
`context.ui.dialog.select` resolves to the picked option's `value` and its list
component renders/filters each option's `title`. The plugin passed
`{ value, label }` options, so the real host rendered blank rows; cancelling the
blank selector returned `undefined`, which the plugin reported as
"Compose cancelled."

The updated fake TUI host now mirrors the real host shape: it rejects options
without a non-empty `title`, resolves the chosen option's `value`, and returns
`undefined` on cancel. Before the code fix, the new tests failed:

```text
✖ TUI compose warns with the unmatched select value instead of silently cancelling
  AssertionError: dialog.select option must have a string title like the real host
  + 'undefined'
  - 'string'

✖ TUI compose errors when the host offers neither dialog.select nor dialog.prompt
  AssertionError: 'row-not-found' !== 'no-dialog'
```

After the fix all tests pass.

## What changed

- `opencode/tui/compose.js`
  - `chooseRow` passes `options: rows.map((row) => ({ value: String(row.id),
    title: rowLabel(row) }))` so the real host renders readable row labels.
  - Accepts the resolved option value (string id or object) and matches by row
    id or `matchRowSelector`; keeps the validated `dialog.prompt` row-id
    fallback.
  - Cancelling row select or text prompt still shows the info toast
    "Compose cancelled."; empty input stays "Nothing to send.".
  - An unmatched select result (unknown id, empty string, or an object with an
    undefined value) shows a warning naming the value and does not prompt or
    send.
  - A host with neither `dialog.select` nor `dialog.prompt` shows an error toast
    with reason `no-dialog`; select/prompt exceptions keep error toasts.
- `test/opencode-tui-plugin.test.js`
  - Fake `dialog.select` rejects missing/empty option `title`, resolves the
    picked option's `value`, and returns `undefined` on cancel. Fake host can
    omit `dialog.prompt` too.
  - Select option assertion now checks `title` (`#1 alpha: waiting`,
    `#2 beta: active work`).
  - Added tests for unmatched/undefined select values warning with the value,
    and for a host without either dialog erroring.
- `.agents/skills/verify-opencode-project-status/scripts/opencode-tui-drive.mjs`
  and `scripts/checks.mjs`
  - Drive fake host mirrors the real `{ value, title }` option shape and
    verifies `option.value` resolution.
  - Drive and assertions cover option titles, the unmatched-select warning
    (board unchanged, no prompt/generate), and the no-dialog error.
- `README.md`, `.agents/skills/verify-opencode-project-status/{SKILL.md,features/README.md,features/opencode-project-status-tui.md}`
  document the real option shape and the cancel/unmatched/no-dialog behavior.
- Install path unchanged: no files added or renamed, so
  `opencode/install-tui.mjs` keeps installing the same five TUI files and
  rewriting the `board.js` import in `compose.js`.

## Verification results

### Unit tests

Command: `npm test`

Result: `45` tests, `45` passed, `0` failed (`verify/unit-tests.log`).

### Project-local verification skill

Command:

```sh
VERIFY_RUN_ID=20261221-board-composer-select \
  bash .agents/skills/verify-opencode-project-status/scripts/verify.sh all
```

Result: exit `0`, `ASSERTIONS: 124 passed, 0 failed` (`doctor 32`, `opencode
59`, `opencode-tui 28`, `visual 4`, unit-test step 1). Scratch
`/tmp/verify-opencode-project-status-20261221-board-composer-select` was removed
by cleanup.

New/updated assertions in `verify/assertions.log`:

- `opencode-tui.compose.select.dispatch` (now checks real `{ value, title }`
  option shape and title `#2 compose-beta: active work`)
- `opencode-tui.compose.unmatched.warning`
- `opencode-tui.compose.nodialog.error`
- `opencode-tui.compose.cancel.empty`
- `opencode-tui.install.layout` (installed `compose.js` import rewrite intact)

Logs and fixtures are under `verify/` (`opencode-tui-drive.log`,
`opencode-tui-installed-compose.js`, `opencode-tui-install.log`,
`opencode-tui-installed-modes.txt`, `assertions.log`, `steps.tsv`,
`summary.txt`, `unit-tests.log`, and board snapshots).

### Visual proof

- `visual-proof/verify-drive.png` - terminal-style render of the real
  fake-host verification output (`1,383,100` bytes, PNG magic
  `89504e470d0a1a0a`).
- `visual-proof/index.md` - capture command, timestamp, source, limits.

### Repo gates

- `node enforce/evidence-check.mjs commits --repo . --range origin/main..HEAD --strict`
- `bash /home/donomarchym/.agents/skills/chief-dispatch/scripts/check-repo-ready.sh . --ship`

## NOT VERIFIED

- Live OpenCode TUI runtime rendering of the select dialog, live
  `dialog.select`/`dialog.prompt`, and live `client.session.generate`: driven
  through the fake OpenCode V2 TUI host in temp HOME/XDG only. No live
  OpenCode/TUI process was started and no real provider was called.
- Live host install/apply in `~/.config/opencode`: not touched; owner/Chief
  reinstall step.
- Isolated real OpenCode runtime still fails in this sandbox at localhost bind
  denial (`ServeError (cause: Error: permission denied 127.0.0.1:0)`, stderr
  `Standalone server exited before reporting readiness`) recorded under
  `verify/opencode-real-runtime-server.log`; live server runtime loading
  remains NOT VERIFIED.
- Independent verification: pending fresh verifier; no `verifier-report.md`
  written by the builder.

## Scope and safety

- Only files in this repository on branch `fix/board-composer-select` were
  edited.
- No writes to `~/.config/opencode`, `~/.agents`, `~/.moshi`, or
  `~/.local/state`; verification used temp HOME/XDG/scratch directories only.
- No secrets in code or tests; no network or real provider call.
