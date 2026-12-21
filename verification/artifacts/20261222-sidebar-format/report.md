# Sidebar board formatting, sequential numbering, and overflow fixes

Run id: `20261222-sidebar-format`
Base: `origin/main` `472b118` (`feat(tui): group sidebar board by category with #id names (#9)`)
Branch: `fix/sidebar-format`

## Goal and root cause

Owner feedback on PR #9: the narrow sidebar board still rendered the wrong
format and font hierarchy, kept board row ids instead of renumbering after
sorting into Apps, Homelab, and Dev Tooling, and needed strict text-overflow
management for the narrower pane.

Root causes in `472b118`:

- `buildRowBlock` built `nameText` from the board `row.id`, so display numbers
  jumped (`#1`, `#6`, `#3`, `#7`, `#9`, ...) after category sorting.
- `renderSegments` wrapped row glyphs and names in `<b>`, making the whole first
  line bold and leaving no weight hierarchy against the bold header and
  category headings.
- `resolveThemePalette` took detail text from `text.muted`, which was faint
  against the live OpenCode theme. The live config under
  `~/.config/opencode` was readable and names the `aura` theme; it was not
  edited. Detail text now uses the readable `text.base` token first and keeps
  muted only as a fallback.
- Width handling relied on `wrapLine`/`truncateLine` but had no explicit
  all-widths invariant test for long unbreakable tokens, long paths, and wrapped
  headings at the narrower pane widths.

## What changed

- `opencode/tui/status.js`
  - `buildPanelModel` now groups rows by category first, then enumerates the
    filtered+sorted visible rows sequentially (`1..N`) in display order
    (Apps -> Homelab -> Dev Tooling, board order within each category).
  - Each block carries `index`, `displayLabel` (`#N`), and the real board `id`,
    `subject`, and `status`; `nameText` is `#N <name>`. Compose still selects
    and updates board rows by board id (unchanged).
  - `resolveThemePalette` picks `detail` from
    `["text.base", "base", "foreground", "text.muted", "muted"]`; neutral glyph
    and divider roles keep their muted/border tokens.
  - Documented the `contentWidth = max(4, width - 2)` floor and the line-width
    guarantee (glyph/indent prefix 2 + wrapped body <= content width).
- `opencode/tui/plugin.js`
  - Row glyph and name segments are plain-weight colored spans (no `<b>`).
  - Bold `<b>` is used only for the panel title and category headings.
  - Detail segments resolve to `palette.detail` (now base foreground).
- Tests
  - `test/opencode-tui-status.test.js`: sequential display numbering and
    retained board ids, palette detail base color, and a pathological fixture
    (long unbreakable token, long artifact path) at widths
    `[8, 10, 14, 18, 24, 30, 42, 60]` asserting every line is within
    `contentWidth(width)` and no characters are dropped.
  - `test/opencode-tui-plugin.test.js`: updated rendered lines to display-order
    `#1..#N`, JSX props for plain-weight glyph/name spans, base-color detail,
    exactly four bold nodes (header + three headings), no `<b>`/`<strong>`
    inside item lines, missing-theme fallback, and reactive re-wrap including
    width 20.
- Verification skill and docs
  - Updated `scripts/opencode-tui-drive.mjs` and `scripts/checks.mjs` for the
    new format, bold-node counts, base detail color, sequential numbering, and
    narrow-width expectations.
  - Added `scripts/render-sidebar-proof.mjs` and wired `verify.sh visual-proof`
    to render a synthetic width-30/width-42 board proof (`sidebar-board.png`)
    alongside the full drive proof (`verify-drive.png`).
  - Updated `SKILL.md`, `features/opencode-project-status-tui.md`,
    `features/README.md`, and `README.md`.

## Before and after board text

### Width 42 before (`472b118`, fixture from `20261221-board-categories`)

```text
Project status · 7
────────────────────────────────────────

Apps
✓ #1 Portstamp
  idle; main 34c42bc; PR #16 merged;
  verifier PASS; CI green

Homelab
! #6 Dctlab
  blockers parked

Dev Tooling
! #3 pstack-setup
  awaits approval
✓ #7 Injection Sentinel
  PASS/merged/green
● #9 verify-tui
  active row with a longer subject that
  wraps cleanly across lines
✗ #10 verify-tui
  blocked row
○ #11 plain
  subject
```

### Width 42 after (`20261222-sidebar-format` synthetic fixture)

```text
Project status · 7
────────────────────────────────────────

Apps
✓ #1 Portstamp
  idle; main 34c42bc; PR #16 merged;
  verifier PASS; CI green

Homelab
! #2 Dctlab
  blockers parked

Dev Tooling
! #3 pstack-setup
  awaits approval
✓ #4 Injection Sentinel
  PASS/merged/green
● #5 verify-tui
  active row with a longer subject that
  wraps cleanly across lines and keeps
  verification/artifacts/20261222-sideba
  r-format/visual-proof/index.md intact
✗ #6 verify-tui
  blocked row
○ #7 plain
  subject
```

Rows now number `#1..#7` in display order, item lines carry no per-segment
bold, and detail text uses the readable base foreground token.

### Width 30 after (`contentWidth=28`)

```text
Project status · 7
────────────────────────────

Apps
✓ #1 Portstamp
  idle; main 34c42bc; PR #16
  merged; verifier PASS; CI
  green

Homelab
! #2 Dctlab
  blockers parked

Dev Tooling
! #3 pstack-setup
  awaits approval
✓ #4 Injection Sentinel
  PASS/merged/green
● #5 verify-tui
  active row with a longer
  subject that wraps cleanly
  across lines and keeps
  verification/artifacts/202
  61222-sidebar-format/visua
  l-proof/index.md intact
✗ #6 verify-tui
  blocked row
○ #7 plain
  subject
max_line_length=28 max_allowed=28
```

## Commands and results

| Command | Result |
| --- | --- |
| `npm test` | 62 tests passed, 0 failed |
| `VERIFY_RUN_ID=20261222-sidebar-format bash .agents/skills/verify-opencode-project-status/scripts/verify.sh all` | exit 0; 134 assertions passed, 0 failed; scratch cleaned |
| `node enforce/evidence-check.mjs commits --repo . --range origin/main..HEAD --strict` | exit 0, `evidence OK` |
| `node enforce/evidence-check.mjs pr --repo . --body pr-body-sidebar-format.md` | exit 1 while independent verifier is pending: `FAIL: verifier verdict is not pass: pending`; checker accepts `- verdict: pass — <independent verifier artifact>` (verdict must start with `pass`) |

The failed adjacent check remains the pre-existing sandbox localhost bind
attempt recorded as `opencode.real-runtime.attempt` (exit 1,
`permission denied 127.0.0.1:0`, `Standalone server exited before reporting
readiness`); it is expected and reported as NOT VERIFIED below.

## Visual proof

- `verification/artifacts/20261222-sidebar-format/visual-proof/sidebar-board.png`
  — terminal-style render of the synthetic width-30 and width-42 board output.
- `verification/artifacts/20261222-sidebar-format/visual-proof/verify-drive.png`
  — terminal-style render of the full fake-host verification log.
- `verification/artifacts/20261222-sidebar-format/visual-proof/index.md` —
  capture commands, timestamps, sources, and limits.

The PNGs are terminal-style renders, not live OpenCode TUI screenshots.

## NOT VERIFIED

- Live OpenCode TUI render of the installed sidebar plugin was not exercised
  here; the owner must reload/refresh the host plugin to see the new format.
- Live `~/.config/opencode` apply was not performed (inspection only; the live
  config names theme `aura`).
- The isolated real OpenCode runtime attempt still fails at sandbox localhost
  bind with `permission denied 127.0.0.1:0` and stderr `Standalone server
  exited before reporting readiness`.
- No push and no PR were created; branch `fix/sidebar-format` is local only.
- Independent verifier verdict is pending.
