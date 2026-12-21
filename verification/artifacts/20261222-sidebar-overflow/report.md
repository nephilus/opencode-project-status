# Sidebar overflow readability verification report (`20261222-sidebar-overflow`)

Goal: make the OpenCode TUI sidebar board readable when the live pane is narrower than the old fixed 42-column layout. Emit lines that fit the host's usable width, stop host text nodes from re-wrapping them, cap overflowing detail/name lines with a clause-boundary `…` ellipsis below 36 columns while keeping full block data, and keep the divider exact-width so it can never wrap.

## Width semantics conclusion

- `props.width`, when supplied by a host, is the full sidebar width in columns. The plugin box declares `paddingLeft: 1` / `paddingRight: 1`, so `contentWidth(width) = max(4, floor(width) - 2)` is the usable text width; the padding is subtracted once.
- The fake TUI host injects a reactive `width` (42 by default) and passes `width` through to the plugin. The real `opencode` binary at `/usr/lib/opencode/opencode` renders `sidebar.content` with input `{ sessionID }` only (no `width`), so the live plugin uses its fallback `DEFAULT_PANEL_WIDTH = 28` (26 usable columns) to fit the narrower live pane shown in the owner screenshot.
- Every emitted sidebar `text` node now carries `wrapMode: "none"`, so the host cannot re-wrap our already-separated lines.
- Divider length is exactly `contentWidth(width)` (`Math.max(1, usableWidth)`) and never longer.

## Overflow policy

- Width >= 36: full word wrapping as before, no ellipsis, no content characters lost.
- Width < 36: detail caps at 2 wrapped lines for width >= 24 and 1 line below 24; names keep short `#N name` labels intact and cap long names at 2 wrapped lines; the last kept line ends in `…` and breaks at the last `;`, `,`, or space boundary before the ellipsis when trimming. Unbreakable tokens wider than the line are still split only when no boundary exists.
- Abbreviated lines and blocks carry `truncated: true`; blocks keep full `subject`, `name`, and `detail` so compose/actions lose nothing.
- Header truncates with `…`; category headings stay bold and wrap by words; one blank line stays between category groups at every width; no blank line inside a row; `statusLines` has no leading blank before the first category.
- Typography unchanged: bold only the header and category headings, plain item lines, tone-colored glyphs, name/detail in base text, neutral glyph muted, no hardcoded colors.

## Commands and results

- `npm test` — 65 tests passed, 0 failed.
- `VERIFY_RUN_ID=20261222-sidebar-overflow bash .agents/skills/verify-opencode-project-status/scripts/verify.sh all` — 134 assertions passed, 0 failed; doctor, unit tests, opencode, opencode-tui, visual-proof, and cleanup all exit 0. Existing isolated real OpenCode runtime attempt still records the sandbox `127.0.0.1:0` bind denial; expected in this environment.
- `node enforce/evidence-check.mjs commits --repo . --range origin/main..HEAD --strict` — PASS after final commit.
- `node /home/donomarchym/.agents/pstack/enforce/evidence-check.mjs pr --repo . --body pr-body-sidebar-overflow.md` — all mandatory sections/evidence pass while `verdict: pending` remains; the checker requires a verdict beginning with `PASS` (e.g. `PASS — verification/artifacts/20261222-sidebar-overflow/verifier-report.md at <sha>`), which the Chief fills after the fresh independent verifier runs.

## Pass/fail checklist

- [x] Model lines at every matrix width `[8, 10, 12, 14, 18, 24, 30, 36, 42, 60, 80]` are <= `contentWidth(width)`.
- [x] Divider length is exactly `contentWidth(width)` at every width and never wraps into a second line.
- [x] Width >= 36 preserves all row content with no ellipsis.
- [x] Width < 36 detail cap is 2 lines at `>= 24`, 1 line below 24; ellipsis at clause/word boundary; `truncated` flags set; full `block.subject` retained.
- [x] Short names are not truncated; long names wrap at most 2 lines then ellipsis below 36.
- [x] Header truncates with ellipsis; category headings wrap by words; category group blank line retained; no blank inside a row.
- [x] Emitted sidebar text nodes use `wrapMode: "none"`; bold remains only on header/category headings; glyph tone and base text colors unchanged; missing-theme fallback unchanged.
- [x] Fake-host drive at width 12 asserts narrow truncation, ellipsis, short-row fit, exact divider, clean spacing, reactive re-widen, and no render without a session id.
- [x] Visual proof captured at live widths 28 (usable 26) and 34 (usable 32) with before/after.
- [ ] Live OpenCode TUI render after host plugin refresh — owner retest, NOT VERIFIED here (fake host only).

## Before / after (synthetic fixture, width 28 -> usable 26)

Before (legacy fixed 42-column model re-wrapped by host text nodes: split divider, stray continuation lines, mid-token breaks):

```text
Project status · 8
──────────────────────────
──────────────

Apps
✓ #1 Portstamp
  idle; main 34c42bc; PR #
16 merged;
  verifier PASS; CI green
✗ #2 Goalie
  CVE bump PR merged; main
 7749039; PR
  CI green; main trusted-i
mage red on
  musl base CVE only
```

After (current model hard-wrapped to usable width 26 with exact divider and clause-boundary ellipsis; full subjects retained in blocks):

```text
Project status · 8
──────────────────────────

Apps
✓ #1 Portstamp
  idle; main 34c42bc; PR
  #16 merged; verifier …
✗ #2 Goalie
  CVE bump PR merged; main
  7749039; PR CI green; …
```

Visual proof: `visual-proof/sidebar-board.png` (widths 28 and 34 before/after) and `visual-proof/verify-drive.png`; capture details in `visual-proof/index.md`.

## NOT VERIFIED

- NOT VERIFIED: live OpenCode TUI render after host plugin refresh (owner retest), fake host only. This artifact dir uses the fake TUI host and terminal-style renders, not a live OpenCode TUI window; live `~/.config/opencode` was not edited and the real OpenCode runtime attempt still fails in this sandbox with `permission denied 127.0.0.1:0`.
