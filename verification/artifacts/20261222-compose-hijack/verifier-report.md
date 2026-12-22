# Independent verifier report — compose dialog Moshi hijack guard

Verdict: PASS

Repo: `/home/donomarchym/Work/opencode-project-status`
Branch: `fix/compose-dialog-moshi-race`
Head verified: `c5d3a6d` (`fix(tui): block Moshi content bursts in compose dialog`)
Base: `origin/main` `7da1f36`
Role: independent verifier (read-only except this report-only commit)

## Goal checked

The compose dialog (`<leader>v`) must not let a Moshi prompt arriving as injected
text plus Enter paste into or submit the owner's draft. Owner typing plus Enter
still submits normally.

## Checklist

### 1. Diff scope — PASS

Command:

```sh
git diff --name-only origin/main..HEAD | awk -F/ '...scope whitelist...'
```

Output:

```text
in_scope=65 out_of_scope=0
```

Changed paths are only `opencode/tui/compose-dialog.js`,
`opencode/tui/compose.js`, `test/opencode-tui-plugin.test.js`,
`.agents/skills/verify-opencode-project-status/*`, `README.md`, and
`verification/artifacts/20261222-compose-hijack/*`. Untracked
`pr-body-*.md` and the pre-existing untracked artifact dirs
(`20261222-sidebar-format-verify/`, `20261222-sidebar-overflow-verify/`) were
not modified. The fresh verification run wrote only its own untracked
`verification/artifacts/20261222-compose-hijack-verify/` dir.

### 2. Behaviour — PASS

Read the full diff of `opencode/tui/compose-dialog.js` and
`opencode/tui/compose.js`.

- (a) Content change with no preceding owner keystroke/accept is stripped:
  `handleContentChange` (`compose-dialog.js:266`) treats a change as
  owner-originated only when a same-turn owner edit key armed the guard or a
  suggestion accept called `noteOwnerEdit`. Otherwise it sets
  `lastChangeInjected = true` and calls `restoreDraft(ownerDraft)`, so injected
  text never enters the shadow draft.
- (b) Injected burst + Enter does not call `session.prompt`: the Enter branch
  checks `lastChangeInjected || pasteBlocked || recentBurst`
  (`compose-dialog.js:410`), restores `ownerDraft`, keeps the dialog open,
  clears the injected marker, and shows the info toast
  `Incoming message while composing - draft kept; press Enter again to send.`
- (c) Deliberate later owner Enter sends only the restored owner draft: after a
  blocked Enter the injected marker clears and `burstEvents = []`, so the next
  Enter calls `submit()` with the restored textarea text.
- (d) Owner typing + Enter still submits: `isEditKey` arms the guard for
  printable/space/backspace/delete/tab without ctrl/meta/alt, and the existing
  custom-dialog tests submit unchanged. `onPaste` is prevented
  (`compose-dialog.js:312`), so normal paste is intentionally disabled in this
  dialog; this is acceptable as a deliberate injection guard and is documented
  in `README.md` Compose and
  `.agents/skills/verify-opencode-project-status/features/opencode-project-status-tui.md`
  ("Moshi content-burst guard rule").
- (e) Burst rule: `HIJACK_BURST_MIN_CHARS = 12` within
  `HIJACK_BURST_WINDOW_MS = 250` ms. This is about 48 chars/sec (~576 WPM),
  far above human typing, so normal typing is not false-blocked. A held-key
  repeat or machine-speed burst that trips it restores the pre-burst draft and
  the info toast says "press Enter again to send", which is acceptable.
- (f) Host-stacked dialog handling: after the host replaces the dialog,
  `settled` makes the old `handleContentChange`, Enter handler, and `handlePaste`
  inert (`compose-dialog.js:315,402,428`); the drive log confirms
  `old_handlers_inert=true`.
- (g) Suggestion Tab/word accepts mark the programmatic edit as owner-originated:
  `compose.js:254-260` wraps `acceptAll`/`acceptWord` to call
  `guard.noteOwnerEdit()` before the suggestion controller's `setText`, and the
  suggestion layer calls those same wrapped methods through the shared active
  controller. The guard is passed via `onGuardReady` (`compose.js:268`,
  `compose-dialog.js:387`). Tab/Esc suggestion handling, Escape cancel without
  sending, and space-hides-ghost behavior remain intact.

Focused tests:

```sh
node --test --test-name-pattern='compose (custom dialog|dialog suggestions)' test/opencode-tui-plugin.test.js
```

Output: `tests 8`, `pass 8`, `fail 0`.

### 3. Tests and drive — PASS

`npm test`:

```text
ℹ tests 69
ℹ pass 69
ℹ fail 0
```

Fresh verify in scratch HOME (builder run dir not overwritten):

```sh
env VERIFY_RUN_ID=20261222-compose-hijack-verify \
  bash .agents/skills/verify-opencode-project-status/scripts/verify.sh all
```

Output ended with:

```text
ASSERTIONS: 136 passed, 0 failed
EXIT=0
```

The fresh drive log
`verification/artifacts/20261222-compose-hijack-verify/verify/opencode-tui-drive.log`
contains the hijack journey:

```text
COMPOSE_DIALOG_HIJACK host_submit_layer=false host_submit_sent=false sent_on_moshi=0 result=interrupted draft="finish the beta" draft_kept=true clear_calls=1
COMPOSE_DIALOG_HIJACK_STACK old_handlers_inert=true sent_on_moshi=0 toast_unchanged=true dialog_on_top="Moshi prompt"
COMPOSE_DIALOG_HIJACK_ENTER blocked=true sent_on_moshi=0 draft_kept="hello" toast="Incoming message while composing - draft kept; press Enter again to send." clear_calls=0
COMPOSE_DIALOG_HIJACK_OWNER_ENTER ok=true sentTail="hello" hijack_sent=false clear_calls=1
COMPOSE_DIALOG_HIJACK_JSON={"injected":{"ownerDraft":"hello","restoredDraft":"hello","sentOnMoshi":0,"blockedToast":"Incoming message while composing - draft kept; press Enter again to send.","blockedVariant":"info","clearDelta":0},"ownerEnter":{"ok":true,"sentTail":"hello","hijackSent":false,"clearCalls":1}}
```

### 4. Evidence — PASS

```sh
node enforce/evidence-check.mjs commits --repo . --range origin/main..HEAD --strict
```

Output: `evidence OK` (exit 0).

`report.md`, `visual-proof/hijack-guard.png`, and `visual-proof/index.md` exist
under `verification/artifacts/20261222-compose-hijack/`. `report.md` has a
`## NOT VERIFIED` section covering live OpenCode TUI/Moshi injection, the
fallback `ui.dialog.prompt` path, and the sandbox localhost bind denial.

### 5. Safety — PASS

Added-line secret scan returned no matches (`secret_grep_end` only). The
verification scripts run installers and the fake host with temp `HOME`,
`XDG_CONFIG_HOME`, and `XDG_STATE_HOME` under the scratch directory; no writes
to real `~/.config/opencode`. No `~/.moshi` or `~/.pi` reads were made by the
verifier. No sudo, no host edits, no push.

## Evidence

Evidence: command: npm test
Evidence: command: bash .agents/skills/verify-opencode-project-status/scripts/verify.sh all
Evidence: command: node enforce/evidence-check.mjs commits --repo . --range origin/main..HEAD --strict
Evidence: artifact: verification/artifacts/20261222-compose-hijack/report.md
Evidence: artifact: verification/artifacts/20261222-compose-hijack/verifier-report.md
Evidence: visual: verification/artifacts/20261222-compose-hijack/visual-proof/hijack-guard.png
