# Sidebar style and compose dialog hijack fixes

Run id: `20261222-sidebar-style-dialog`
Base: `origin/main` `f2a21c2` (`fix(tui): make narrow sidebar rows readable with ellipsis (#11)`)
Branch: `fix/sidebar-style-and-dialog`

## Goal

Three owner-reported fixes from the live OpenCode screenshot (2026-12-22):
remove the standalone `────` divider under `Project status` that overlapped the
host sidebar box, restore the default-sidebar font/color hierarchy (white
primary text, slightly greyed detail, one font with bold only on the title and
category headings), and stop a Moshi prompt arrival from submitting or closing
the `<leader>v` compose dialog with a partial draft.

## Checklist

- [x] (1) Divider removed from `buildPanelModel` output and `plugin.js` UI.
  `statusLines` already had no divider; panel layout is now header, one blank
  line, then categories. Tests, fake-host drive, checks, proof script, docs,
  and README updated.
- [x] (2) One font hierarchy restored. `resolveThemePalette().detail` picks
  `text.muted`/`muted`/`text.faint`/`faint`; unused `header`/`divider` palette
  roles removed. Panel title and category headings use `palette.name`
  (`text.base`, white) with `<b>`; row name lines use `palette.name` plain
  weight; detail lines use `palette.detail` (`text.muted`); glyphs keep their
  tone colors. Palette, JSX, drive, and checks tests updated.
- [x] (3) Compose dialog hijack fixed. Submit is handled only by the compose
  textarea's `onKeyDown` Enter handler (no shift/ctrl/meta,
  `preventDefault`/`stopPropagation`). The modal `dialog.prompt.submit` command
  layer is removed; only the plugin-specific escape layer remains, scoped to
  the compose textarea's editor target and enabled while compose is focused.
  Host-driven close/replacement (Moshi dialog pushed on top or host clear)
  now resolves interrupted: `{ ok: false, reason: "interrupted", draft }`,
  never sends the partial draft, never calls `dialog.clear()` on the
  interrupting host dialog, and keeps the typed text. Fake-host unit tests and
  the drive simulate a host `dialog.prompt.submit` dispatch plus a pushed Moshi
  dialog. Feature docs and Gotchas updated.
- [x] (4) Tests/docs/artifacts updated: `test/opencode-tui-status.test.js`,
  `test/opencode-tui-plugin.test.js`, `scripts/checks.mjs`,
  `scripts/opencode-tui-drive.mjs`, `scripts/render-sidebar-proof.mjs`,
  `scripts/verify.sh`, feature docs, verification skill docs, README, new
  artifact dir with `report.md`, `verify/`, and `visual-proof/` PNGs + index.

## Hijack mechanism found

The concrete path was mechanism (a) plus the shared modal command id: the
custom compose dialog registered a priority-1 modal keymap layer for the host's
own `dialog.prompt.submit` command id, scoped to its textarea. That id is the
host prompt dialog's submit command. When a Moshi prompt arrived (host prompt
dialog opening and/or host submit dispatch), the host's submit path could
resolve our layer's `dialog.prompt.submit` command and run our `submit()`
immediately, finishing compose with whatever partial draft was typed. Separately,
the dialog's `onClose` callback treated every host-driven close as cancel and
called `dialog.clear()`, which could also clear the incoming Moshi dialog; the
global/unscoped escape layer could cancel compose from another focused host
dialog. The fix removes the submit command layer entirely (textarea Enter only),
scopes escape to the compose textarea, and makes external close interrupt
without sending or clearing the host dialog.

## Before / after (width 28, usable 26)

Before (`f2a21c2`): `Project status · 8`, then a 26-column `─` divider line,
then a blank line and categories; header accent, detail base white (too flat).

```text
Project status · 8
──────────────────────────

Apps
✓ #1 Portstamp
  idle; main 34c42bc; PR
  #16 merged; verifier …
```

After (current):

```text
Project status · 8

Apps
✓ #1 Portstamp
  idle; main 34c42bc; PR
  #16 merged; verifier …
```

Width 34 (usable 32) behaves the same: no divider line, header `Project status
· 8` bold white base, headings `Apps`/`Homelab`/`Dev Tooling` bold white base,
name lines white base plain weight, detail lines muted `#9398a2`. Proof text is
in `verify/sidebar-board-render.txt`; the PNGs are `visual-proof/sidebar-board.png`
(before/after widths 28 and 34 plus compose hijack guard) and
`visual-proof/verify-drive.png` (full fake-host drive summary).

## Commands run

```sh
npm test
# 66 tests passed, 0 failed

VERIFY_RUN_ID=20261222-sidebar-style-dialog \
  bash .agents/skills/verify-opencode-project-status/scripts/verify.sh all
# 134 assertions passed, 0 failed; doctor, unit tests, opencode, opencode-tui,
# visual-proof, cleanup all green

node enforce/evidence-check.mjs commits --repo . --range origin/main..HEAD --strict
# evidence OK
```

## Verification evidence

- `verify/opencode-tui-drive.log`: `STYLE_THEME header=#e0e0e1 name=#e0e0e1
  detail=#9398a2 ...`, `STYLE_ROLES header=base+bold category=base+bold
  glyph=tone+plain name=base+plain detail=muted continuation=2-space-indent`,
  `PANEL_STYLE_JSON` `headerFg=#e0e0e1`, `detailFg=#9398a2`, `noDivider=true`,
  `boldNodeCount=4`, `rowBoldNodeCount=0`, and
  `COMPOSE_DIALOG_HIJACK host_submit_layer=false host_submit_sent=false
  sent_on_moshi=0 result=interrupted draft="finish the beta" draft_kept=true
  clear_calls=1`.
- `verify/assertions.log`: 134 PASS lines, 0 FAIL (opencode 59, opencode-tui 33,
  visual 7, plus doctor/steps/unit).
- `verify/sidebar-board-render.txt`: widths 28 (usable 26) and 34 (usable 32),
  before legacy divider re-wrap extra lines, after `divider=none
  style=header:base+bold,headings:base+bold,names:base,detail:muted` with
  `max_line_length <= max_allowed`.
- Visual proof: `visual-proof/sidebar-board.png` and `visual-proof/verify-drive.png`
  with capture commands and limits in `visual-proof/index.md`.

## NOT VERIFIED

- Live OpenCode TUI after host plugin refresh: owner retest after Chief
  refreshes the host plugin. Verification here is the fake TUI host plus
  unit/drive checks, not a live OpenCode window.
- Live Moshi prompt arrival in the real host and live compose send: the
  hijack path is reproduced through the documented fake-host dialog/keymap
  contract (host dispatch of `dialog.prompt.submit` and pushed host dialog
  invoking `onClose`); the live host binary was not read or driven.
- Real OpenCode server runtime isolation attempt still records the sandbox
  localhost bind denial (`permission denied 127.0.0.1:0`) in
  `verify/opencode-real-runtime-server.log`.
- No live `~/.config/opencode` edits, no `~/.moshi` or `~/.pi` reads, no sudo,
  no nono profile changes, no push or PR opened.

## Independent verifier

Pending fresh independent verifier (did not write this change). Passing PR-body
wording once verified:

- agent/session: `<fresh agent/session id>`
- verdict: `PASS — verification/artifacts/20261222-sidebar-style-dialog/verifier-report.md at <SHA>`

Note: `enforce/evidence-check.mjs pr` currently requires a verdict starting
with `PASS`, so the untracked draft PR body keeps `pending` per owner
instruction and must switch to the PASS wording above before opening.
