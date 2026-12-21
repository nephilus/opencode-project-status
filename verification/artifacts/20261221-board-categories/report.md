# Board categories and `#id name` row layout

Run id: `20261221-board-categories`

## Goal and root cause

The sidebar board at base `555a7e2` rendered every row as one inline
`Name: detail` line with a tone glyph, put a blank line between every project
block, ignored project categories, and displayed operations rows (`Reminders`,
`Chief runtime`). In the narrow default sidebar the blank spacers and inline
detail made wrapped rows hard to scan, and rows had no stable id label matching
the compose row picker.

The change makes the first line of each row `#<id> <project name>` with the
tone glyph prefix, moves the detail text below as muted data lines, groups rows
under ordered `Apps`, `Homelab`, and `Dev Tooling` headings, hides operations
rows from display and count, and removes the per-row blank spacer.

## What changed

- `opencode/tui/status.js`
  - Added exported ordered `CATEGORIES` (`Apps`, `Homelab`, `Dev Tooling`),
    `DEFAULT_CATEGORY`, `categoryForRow(row)`, and `isOperationsRow(row)`.
    Classification uses the parsed project name before the first colon with
    case and `-`/`_`/space normalization; unmatched names fall into
    `Dev Tooling`.
  - `isDisplayableRow` / `visibleRows` now drop operations rows by
    `metadata.kind === "operations"` and by `Reminders` / `Chief runtime`
    project names, alongside existing deleted/archived filtering.
  - `buildRowBlock` renders the glyph plus `#<id> <name>` in the `name` role on
    the first line, then wraps the detail in `detail` role lines under a
    two-column hanging indent. Long names wrap in `name` role without
    truncation.
  - `buildPanelModel` computes the header count from displayed rows only and
    returns ordered `groups` with wrapped `headingLines` and blocks. Blank
    lines are not part of row blocks; `statusLines` and the renderer place one
    blank line only after the divider and between category groups.
- `opencode/tui/plugin.js`
  - Renders category headings in bold base `text.base`, then each row's
    segments in display order. Existing header accent, divider border, tone
    glyph, muted detail, missing-theme fallback, `sidebar.content` slot,
    `<leader>b` side-bar restore, `<leader>d` toggle, route auto-show, watcher
    reload, and compose paths remain intact.
- `test/opencode-tui-status.test.js`, `test/opencode-tui-plugin.test.js`
  - Updated layout assertions and added category-classifier, normalization,
    operations-hiding, displayed-count, `#<id> <name>`, category-heading
    styling, no-per-row-blank, wrapped-row, and theme-token coverage.
- `.agents/skills/verify-opencode-project-status/scripts/opencode-tui-drive.mjs`,
  `scripts/checks.mjs`, `scripts/verify.sh`, skill docs, and `README.md`
  - Updated fake-host assertions and documentation to the new category layout,
    `#<id> <name>` first lines, hidden operations rows (`Project status · 7`
    instead of `· 9` for the driver fixture), and category-group spacing.

## Before and after panel text

Both captures use the same driver fixture rows at width 42 and width 12. The
base capture is from `verification/artifacts/20261221-sidebar-integration/verify/opencode-tui-drive.log`;
the after capture is from this run's
`verification/artifacts/20261221-board-categories/verify/opencode-tui-drive.log`.

### Width 42: before

```text
Project status · 9
────────────────────────────────────────

✓ Portstamp: idle; main 34c42bc; PR #16
  merged; verifier PASS; CI green

! pstack-setup: awaits approval

● Reminders: active

! Dctlab: blockers parked

✓ Injection Sentinel: PASS/merged/green

✓ Chief runtime: merged+live

● verify-tui: active row with a longer
  subject that wraps cleanly across
  lines

✗ verify-tui: blocked row

○ plain: subject
```

### Width 42: after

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

### Width 12: before

```text
Project s…
──────────

✓ Portstam
  p: idle;
  main
  34c42bc;
  PR #16
  merged;
  verifier
  PASS; CI
  green

! pstack-s
  etup:
  awaits
  approval

● Reminder
  s:
  active

! Dctlab:
  blockers
  parked

✓ Injectio
  n
  Sentinel
  :
  PASS/mer
  ged/gree
  n

✓ Chief
  runtime:
  merged+l
  ive

● verify-t
  ui:
  active
  row with
  a longer
  subject
  that
  wraps
  cleanly
  across
  lines

✗ verify-t
  ui:
  blocked
  row

○ plain:
  subject
```

### Width 12: after

```text
Project s…
──────────

Apps
✓ #1
  Portstam
  p
  idle;
  main
  34c42bc;
  PR #16
  merged;
  verifier
  PASS; CI
  green

Homelab
! #6
  Dctlab
  blockers
  parked

Dev
Tooling
! #3
  pstack-s
  etup
  awaits
  approval
✓ #7
  Injectio
  n
  Sentinel
  PASS/mer
  ged/gree
  n
● #9
  verify-t
  ui
  active
  row with
  a longer
  subject
  that
  wraps
  cleanly
  across
  lines
✗ #10
  verify-t
  ui
  blocked
  row
○ #11
  plain
  subject
```

## Category mapping

Live board mapping for rows 1..13 from
`/home/donomarchym/.local/state/omp-project-status/board.json` was **not
available** in this workspace. The read was denied by the sandbox
(`Operation not permitted`), and the credential gate states that the board path
is not granted to workers and must not be read. No workaround was attempted.
The owner-supplied rules map project names as follows:

| Project name (normalized) | Category |
| --- | --- |
| `portstamp`, `portstamp bootc` (`portstamp-bootc`/`portstamp_bootc`), `goalie` | Apps |
| `dctlab` | Homelab |
| `hc-tidy`, `chief-ops`, `agent-sandbox`, `bootstrap-agentic-dev`, `pstack-setup`, `injection-sentinel`, `omp-project-status`, `opencode-project-status`, any unmatched name | Dev Tooling |
| `reminders`, `chief runtime`, or any row with `metadata.kind === "operations"` | Hidden (operations) |

Driver fixture mapping (same rows as the before capture):

| Row id | Subject name | Result | Category |
| --- | --- | --- | --- |
| 1 | Portstamp | shown | Apps |
| 2 | verify-tui | hidden (deleted) | - |
| 3 | pstack-setup | shown | Dev Tooling |
| 4 | Reminders | hidden (operations) | - |
| 5 | verify-tui | hidden (archived) | - |
| 6 | Dctlab | shown | Homelab |
| 7 | Injection Sentinel | shown | Dev Tooling |
| 8 | Chief runtime | hidden (operations) | - |
| 9 | verify-tui | shown | Dev Tooling |
| 10 | verify-tui | shown | Dev Tooling |
| 11 | plain | shown | Dev Tooling |

## Commands and results

| Command | Result |
| --- | --- |
| `npm test` | 60 tests passed, 0 failed |
| `VERIFY_RUN_ID=20261221-board-categories bash .agents/skills/verify-opencode-project-status/scripts/verify.sh all` | exit 0; 131 assertions passed, 0 failed; scratch cleaned |
| `node enforce/evidence-check.mjs commits --repo . --range origin/main..HEAD --strict` | evidence OK (verified after commit; see final gate run) |
| `bash /home/donomarchym/.agents/skills/chief-dispatch/scripts/check-repo-ready.sh --ship .` | READY (verified after commit; see final gate run) |

## Visual proof

- `verification/artifacts/20261221-board-categories/visual-proof/verify-drive.png`
- `verification/artifacts/20261221-board-categories/visual-proof/index.md`

The PNG is a terminal-style render of `verify/summary.txt` from the fake-host
drive, not a live OpenCode TUI screenshot.

## Skipped items and blockers

- Live `~/.config/opencode` apply, live OpenCode TUI runtime loading/render,
  and live compose send remain owner host steps and are NOT VERIFIED here.
- The isolated real OpenCode runtime attempt still fails at sandbox localhost
  bind (`permission denied 127.0.0.1:0`, `Standalone server exited before
  reporting readiness`), recorded in `verify/opencode-real-runtime*.log`.
- Blocked: mapping rows 1..13 of the live board file, because the sandbox and
  credential gate deny reading that owner state path.
- No push and no PR were made, per the work unit instruction.
