# Independent verifier report: board composer live dialog glitch fix

Run ID: `20261221-board-composer-live`
Date: 2026-12-21
Repo: `~/Work/opencode-project-status`
Branch: `fix/board-composer-live-glitch`
Builder commit: `ad2e373a9340f63cfb1f3bf55428242d6351d287`
Base: `origin/main` at `21d6c208762622dd9855896b98901f5c1e7554c9`

## VERDICT: PASS

The branch fixes the owner-reported `<leader>v` compose dialog glitch
(disappearing dialog leaving a thin grey top line after Tab/space) at the real
host reconciler contract, passes unit tests and the full verification drive,
carries committed strict evidence and visual proof, and was not pushed or
applied to the host config.

## Checklist

1. **Diff scope** — PASS.
   `git diff --name-status origin/main..HEAD` lists only:
   `.agents/skills/verify-opencode-project-status/{SKILL.md,features/opencode-project-status-tui.md,scripts/checks.mjs,scripts/opencode-tui-drive.mjs}`,
   `README.md`, `opencode/tui/{compose-dialog.js,suggest.js}`,
   `test/opencode-tui-plugin.test.js`, and
   `verification/artifacts/20261221-board-composer-live/**` (report, verify
   logs/snapshots, `visual-proof/verify-drive.png` and `index.md`). No
   out-of-scope files, no `.pstack`/workflow/package changes, no host files
   inside the repo. Secret scan of the diff found only benign prose matches for
   the word "tokens"; no keys, tokens, or private key material. `git status
   --porcelain=v1` was empty before and after the verification runs.

2. **`npm test`** — PASS: 59 tests, 59 passed, 0 failed, exit 0 (including
   `compose custom dialog accepts one word, and typing a space hides the ghost
   without closing the dialog`).

3. **`verify.sh all`** — PASS: fresh run ID
   `20261221-verify-board-composer-live-t65`, exit 0,
   `ASSERTIONS: 129 passed, 0 failed`, scratch
   `/tmp/verify-opencode-project-status-20261221-verify-board-composer-live-t65`
   removed by cleanup and the fresh
   `verification/artifacts/20261221-verify-board-composer-live-t65/` directory
   deleted after capture so the working tree stayed clean.

4. **Host reconciler root cause and implementation** — PASS.
   Read-only inspection of `/usr/lib/opencode/opencode` (274,344,112 bytes)
   confirmed the claimed contract at the byte offsets:
   - `$A` at 173342272 defines `N(parent, child, ...)`: functions route to
     `qC((k)=>Z(Q,f(),k,C),G)`, i.e. dynamic children are reconciled by `Z`.
   - `Z` at 173343600 unwraps function values with
     `while(typeof C==="function")C=C();`, returns early when `f===C`, and on
     `f==null||x==="boolean"` calls `j(Q,C,G)` with no anchor.
   - `j` at 173344439 begins with
     `if(C===void 0){let x;while(x=K(Q))m(Q,x);return G&&u(Q,G),G??""}`,
     which removes **every** child of parent `Q` when the dynamic value turns
     `undefined`, including static `insertNode` siblings.
   - `Uc` (`createComponent`) at 173293173 wraps the component in `En(...)`,
     and Solid `Show` (`w`) at 173296392 returns a memo; when `when` is falsy
     it returns `e.fallback` (`undefined`), matching the reported trigger.
   Code confirms the fix:
   - `opencode/tui/compose-dialog.js` attaches header, textarea, hints, and
     the ghost box only with `runtime.insertNode(...)`
     (`runtime.insertNode(root, padded)`, `runtime.insertNode(root, ghostNode)`),
     and `txt()` uses `runtime.insert(textNode, String(value))` on a fresh
     text node with no siblings. `canUseCustomComposeDialog` no longer requires
     `Show`/`createComponent`.
   - `opencode/tui/suggest.js` `createGhostNodeFromSignal` builds a static
     absolute `box` with a static `text` child, toggles `visible` and
     `left`/`top` in `runtime.effect`, and updates the text child with
     `runtime.insert(text, () => ghost ? ghost.text : "")` (always returns a
     string, never `undefined`, on a childless text node). No `Show`,
     `createComponent`, or dynamic `insert(parent, undefined/accessor)` on a
     parent with static siblings exists anywhere in `opencode/tui/`.
     `loadOpentuiRuntime` no longer loads `Show`/`createComponent`.

5. **Regression harness catches the old code** — PASS.
   `verification/artifacts/20261221-board-composer-live/verify/root-cause-ab.log`
   records old-code failures under the updated unit and drive harnesses. I
   independently re-ran the unit A/B in `/tmp/t65-ab` (`git archive origin/main`
   plus the branch's `test/opencode-tui-plugin.test.js`): old code exits 1 with
   `AssertionError [ERR_ASSERTION]: dialog must contain a textarea` at
   `dialogControls` line 1924 from the test at line 2109. The test asserts the
   textarea/static children stay mounted after space hides the ghost and that
   Tab word accept keeps the remainder; the drive asserts
   `COMPOSE_DIALOG_TAB/ESC/SPACE ... textareaMounted=true` and
   `COMPOSE_DIALOG_JSON.space.staticChildrenMounted=true`, checked by
   `scripts/checks.mjs`.

6. **Repo gates** — PASS.
   `node enforce/evidence-check.mjs commits --repo . --range origin/main..HEAD --strict`
   exits 0 with `evidence OK`.
   `bash /home/donomarchym/.agents/skills/chief-dispatch/scripts/check-repo-ready.sh --ship .`
   exits 0 with `READY: . (ship mode)` including
   `PASS: ship branch: fix/board-composer-live-glitch`,
   `PASS: no uncommitted tracked changes`,
   `PASS: commits ahead of origin/main: 1`,
   `PASS: strict commit evidence resolves for origin/main..HEAD`, and
   `PASS: committed verification artifacts exist under verification/artifacts/`.

7. **Visual proof** — PASS.
   `verification/artifacts/20261221-board-composer-live/visual-proof/verify-drive.png`
   exists, 1,396,694 bytes, PNG magic `89504e470d0a1a0a`.
   `verification/artifacts/20261221-board-composer-live/visual-proof/index.md`
   names what it shows, the exact `capture-proof terminal` command, capture
   timestamp `2026-12-21T14:43:55Z`, source `verify/summary.txt`, and the
   fake-host/headless limits.

8. **No push, no PR, host config untouched** — PASS.
   `git ls-remote --heads origin fix/board-composer-live-glitch` and
   `git ls-remote origin | grep board-composer-live-glitch|ad2e373` returned
   nothing, so the branch was not pushed. The host-installed plugin files under
   `~/.config/opencode/plugins/opencode-project-status/` still hash-match the
   `21d6c20` sources (including the old `Show`-memo `compose-dialog.js` and
   `suggest.js`, which differ from the branch fix); installed
   `status.js`/`compose.js`/`omp-project-status.js` match the installer output
   for `21d6c20`, and `lib/omp-project-status/{board.js,board-actions.js}`
   hash-match `21d6c20`. No host file was edited by this verification.
   `gh pr list` could not confirm PR absence because `gh` is unauthenticated
   (`HTTP 401`), but no PR can exist from an unpushed branch.

## Skipped items

- `gh pr list --head fix/board-composer-live-glitch` failed with `HTTP 401:
  Requires authentication`; PR absence is established by the branch never
  being pushed to `origin`.
- Live OpenCode TUI runtime loading/rendering and live compose prompt send
  remain NOT VERIFIED here, as documented by the verification skill (fake-host
  drive and sandbox localhost bind denial in
  `verify/opencode-real-runtime-server.log`). The host plugin was not
  reinstalled into `~/.config/opencode`.

## Blockers

None.
