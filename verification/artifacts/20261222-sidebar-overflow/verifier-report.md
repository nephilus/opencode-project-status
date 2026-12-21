# Independent verifier report: sidebar overflow readability

Verdict: PASS

Independent verifier, read-only except this report-only commit. Repo `/home/donomarchym/Work/opencode-project-status`, branch `fix/sidebar-overflow-readability`, HEAD `ae00935` against `origin/main` `fd54d8f`.

## Checklist

### 1. Diff scope — PASS

Command:

```sh
git diff --name-status origin/main..HEAD
git status --porcelain=v1
sha256sum pr-body-sidebar-overflow.md
```

Output: diff touches only allowed paths: `.agents/skills/verify-opencode-project-status/{SKILL.md,features/opencode-project-status-tui.md,scripts/{checks.mjs,opencode-tui-drive.mjs,render-sidebar-proof.mjs,verify.sh}}`, `README.md`, `opencode/tui/{plugin.js,status.js}`, `test/opencode-tui-{plugin,status}.test.js`, and added files under `verification/artifacts/20261222-sidebar-overflow/`. Untracked `pr-body-sidebar-overflow.md` stayed untouched at sha256 `54698d40499a66ec61d9f9aaeadadb63ae2f380c7527b0d8bfc1ffc868257990`; no tracked working-tree modifications.

### 2. Behaviour — PASS

Read `opencode/tui/status.js`, `opencode/tui/plugin.js`, and `opencode/tui/compose.js`:

- `DEFAULT_PANEL_WIDTH = 28`, `MIN_CONTENT_WIDTH = 4`, `FULL_WRAP_MIN_WIDTH = 36`, `MEDIUM_DETAIL_MIN_WIDTH = 24`; `contentWidth(width) = max(4, floor(width) - 2)` (fallback 28 -> 26 usable).
- Divider is `"─".repeat(Math.max(1, maxWidth))`, exactly `contentWidth` characters; verified 26 chars at width 28 and 32 at width 34 in `verify/sidebar-board-render.txt`.
- Every emitted sidebar `text` node in `plugin.js` carries `wrapMode: "none"` (grep found all 8 `jsx("text",` sites; each has `wrapMode: "none"`).
- `wrapTruncated` caps lines and applies `appendEllipsis` at the last `;`, `,`, or space boundary; returns `truncated: true`; blocks carry `truncated` and line objects carry `truncated`. Example outputs: width 20/1 line `["idle; main 34c42bc;…"]`, width 20/2 lines `["idle; main 34c42bc;","PR #16 merged; …"]`, width 12/1 line `["idle; main …"]`.
- Blocks retain full `subject`, `name`, and `detail`; item lines render only `span` segments with no `<b>`/`<strong>`; detail role resolves through `palette.detail` which prefers `text.base` before `text.muted`.
- Width matrix 4..80 over rows with clauses, commas/semicolons, long unbreakable tokens, and long names: `WIDTH_MATRIX_FAILURES 0` (every line <= usable width, divider exact, every name line starts with its tone glyph, width >= 36 has no ellipsis/truncation and preserves all non-whitespace content, detail cap 1 line below 24 and 2 lines at >= 24, full subject/detail retained).
- At width >= 36 full wrapping preserves all content with no `…`; below 36 names cap at 2 lines and details cap 1/2 lines with `…`.

### 3. Tests and full verify — PASS

Command:

```sh
npm test
VERIFY_RUN_ID=20261222-sidebar-overflow-verify bash .agents/skills/verify-opencode-project-status/scripts/verify.sh all
```

Output: `npm test` -> `tests 65`, `pass 65`, `fail 0`. Fresh verify run (builder's `20261222-sidebar-overflow` artifacts not overwritten) -> `ASSERTIONS: 134 passed, 0 failed`, `VERIFY_EXIT:0`; doctor, unit tests, opencode, opencode-tui, visual-proof, cleanup all exit 0.

### 4. Evidence — PASS

Command:

```sh
node enforce/evidence-check.mjs commits --repo . --range origin/main..HEAD --strict
```

Output: `evidence OK` (exit 0).

Artifacts present: `report.md`, `visual-proof/sidebar-board.png` (PNG magic `89504e470d0a1a0a`, 214196 bytes), `visual-proof/verify-drive.png` (PNG magic `89504e470d0a1a0a`, 1513732 bytes), `visual-proof/index.md`. `report.md` and visual-proof limits contain `NOT VERIFIED: live OpenCode TUI render after host plugin refresh` (fake host only). `verify/sidebar-board-render.txt` shows width 28/34 BEFORE legacy host re-wrap with `before_reflow_extra_lines=8` (split divider, stray continuation lines) and AFTER clean output with ellipsis, `max_line_length=26/32`, `divider_length=26/32`; `sidebar-board.png` renders those same BEFORE/AFTER sections.

### 5. Safety — PASS

No secrets in source or verification diffs (credential-pattern scan only matched ordinary prose words such as "token"). Verification scripts and drive use temp HOME/XDG under `/tmp`; no live `~/.config/opencode` edits, no `~/.moshi` or `~/.pi` reads. No sudo, no host edits, no push.

## Evidence

- artifact: `verification/artifacts/20261222-sidebar-overflow/verifier-report.md` — this checklist and PASS verdict
- artifact: `verification/artifacts/20261222-sidebar-overflow/report.md` — builder verification report with NOT VERIFIED live TUI limit
- artifact: `verification/artifacts/20261222-sidebar-overflow/visual-proof/sidebar-board.png` — before/after widths 28 and 34 visual proof
- artifact: `verification/artifacts/20261222-sidebar-overflow/visual-proof/verify-drive.png` — fake-host drive visual proof
- artifact: `verification/artifacts/20261222-sidebar-overflow/visual-proof/index.md` — capture commands, sources, limits
- artifact: `verification/artifacts/20261222-sidebar-overflow/verify/assertions.log` — 134 PASS, 0 FAIL
- artifact: `verification/artifacts/20261222-sidebar-overflow/verify/sidebar-board-render.txt` — exact after divider lengths 26/32 and before reflow counts
- command: `npm test` — 65 tests passed
- command: `node enforce/evidence-check.mjs commits --repo . --range origin/main..HEAD --strict` — evidence OK
- command: `bash .agents/skills/verify-opencode-project-status/scripts/verify.sh all` — full verification exit 0
