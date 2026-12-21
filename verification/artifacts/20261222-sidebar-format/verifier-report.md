# Independent verifier report - sidebar format fixes

Verdict: **PASS**

Role: independent verifier (did not author the change).
Repo: `/home/donomarchym/Work/opencode-project-status`
Branch: `fix/sidebar-format` at `3016cd0` against `origin/main` `472b118`.
Goal: owner-requested sidebar format fixes - sequential `#1..N` numbering in
Apps -> Homelab -> Dev Tooling order with board ids kept for compose, no bold
on item lines (bold only panel title and category headings), readable
`text.base` detail color with `text.muted` fallback, and a hard per-line width
guarantee at narrow pane widths with wrapping and long-token splitting.

## 1. Diff scope - PASS

Command:

```sh
git diff --name-status origin/main..HEAD
```

Touched paths are limited to `opencode/tui/{status.js,plugin.js}`,
`test/opencode-tui-{status,plugin}.test.js`,
`.agents/skills/verify-opencode-project-status/*`, `README.md`, and
`verification/artifacts/20261222-sidebar-format/`. Untracked
`pr-body-sidebar-format.md` is untouched. One commit in range:
`3016cd0 fix(tui): renumber sidebar rows and fix item typography`.

## 2. Behaviour - PASS

Read `opencode/tui/status.js`, `opencode/tui/plugin.js`, and
`opencode/tui/compose.js`.

- `buildPanelModel` filters operations rows, groups into the fixed `CATEGORIES`
  order (`Apps`, `Homelab`, `Dev Tooling`), then numbers blocks sequentially in
  render order (`index`, `displayLabel` `#N`). Each block keeps the real board
  `id`, `subject`, and `status`. Verified by importing `status.js` on the
  fixture board ids `1,6,3,7,9,10,11`: blocks map `#1(id=1)`, `#2(id=6)`,
  `#3(id=3)`, `#4(id=7)`, `#5(id=9)`, `#6(id=10)`, `#7(id=11)`.
- Compose consumers (`compose.js`) still select/update rows by board id
  (`row.id`, `rowLabel` uses `#${row.id}`, `matchRowSelector` matches ids), and
  the board action update path is unchanged.
- `renderSegments` emits plain colored spans for glyph and name segments with no
  `<b>`/`<strong>`; bold `<b>` remains only on the panel header and category
  headings. Verified by grep of `plugin.js`: `<b>` appears at header and
  heading only.
- `resolveThemePalette` detail lookup order starts `text.base`, `base`,
  `foreground`, then `text.muted`, `muted`. Verified:
  `resolveThemePalette({text:{base:"#base",muted:"#muted"}}).detail === "#base"`;
  muted-only theme returns `"#muted"`.
- Line width: header is truncated to `contentWidth(width)`, divider repeats
  `contentWidth(width)`, headings and messages wrap to `maxWidth`, and row
  name/detail bodies wrap to `maxWidth - 2` with a 2-column glyph/indent prefix.
  Independent script over the width-30/42 fixture: `max_len=28` vs `28` and
  `max_len=40` vs `40`. A 400-char unbreakable token at widths
  `4,6,8,10,14,18,24,30,42,80` never exceeded `contentWidth` and the full token
  survived the split. No content-loss or overflow point found.
- Fixture render at widths 30 and 42 matches `buildPanelModel`/`statusLines`
  output exactly (PNG content inspected directly).

## 3. Tests - PASS

`npm test`:

```text
ℹ tests 62
ℹ pass 62
ℹ fail 0
```

Fresh verification run (builder artifacts untouched):

```sh
VERIFY_RUN_ID=20261222-sidebar-format-verify \
  bash .agents/skills/verify-opencode-project-status/scripts/verify.sh all
```

Exit 0, `ASSERTIONS: 134 passed, 0 failed`, scratch cleaned. Includes
`opencode-tui.panel.style`, `opencode-tui.panel.categories`,
`opencode-tui.panel.width`, `opencode-tui.panel.theme.fallback`, and all 7
visual-proof assertions.

## 4. Commits and evidence - PASS

```sh
node enforce/evidence-check.mjs commits --repo . --range origin/main..HEAD --strict
```

Output: `evidence OK` (exit 0).

Builder artifacts exist under `verification/artifacts/20261222-sidebar-format/`:
`report.md`, `visual-proof/sidebar-board.png`,
`visual-proof/verify-drive.png`, `visual-proof/index.md`. `report.md` carries a
`## NOT VERIFIED` section covering live OpenCode TUI render, live
`~/.config/opencode` apply, sandbox localhost bind denial, no push/PR, and the
prior pending verifier verdict.

Independent view of `visual-proof/sidebar-board.png` shows the sequential
`#1..#7` rows in Apps/Homelab/Dev Tooling order, wrapped details, and the
`max_line_length=28/40` markers for widths 30 and 42, matching the model output.

## 5. Safety - PASS

No secrets found in the diff or artifacts (credential/private-key pattern scan
returned only benign test-token and documentation matches). No live
`~/.config/opencode` edits were made or recorded by the diff; the verification
skill uses temp HOME/XDG directories only. No `~/.moshi` or `~/.pi` reads were
performed. No sudo or host edits.

## Evidence

Evidence: artifact: `verification/artifacts/20261222-sidebar-format/verifier-report.md` - this independent verifier checklist with PASS verdict

Evidence: artifact: `verification/artifacts/20261222-sidebar-format/report.md` - builder report with before/after, commands, and NOT VERIFIED limits

Evidence: artifact: `verification/artifacts/20261222-sidebar-format/visual-proof/sidebar-board.png` - width 30 and 42 sidebar board visual proof inspected directly

Evidence: command: `npm test` - 62 tests passed, 0 failed

Evidence: command: `bash .agents/skills/verify-opencode-project-status/scripts/verify.sh all` - fresh run id 20261222-sidebar-format-verify exited 0 with 134 assertions passed, 0 failed
