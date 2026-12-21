# Independent verifier report: sidebar integration

Verdict: PASS
Branch: `feat/sidebar-integration`, HEAD `b0d75f68a7afe49add968f96abc9fbe7a9afd0dc`
Base: `origin/main` `c7eef88cb33c1b4a602e1cdca750f9030d935716`
Unit: independent verification of the project status board move from a custom
`session.panel` claim into the host default right sidebar (`sidebar.content`
with `{sessionID}` input). Goal: confirm the board lives in the default sidebar,
host `<leader>b` hides/restores it, `<leader>d` toggles the board without
breaking host sidebar toggles, compose stays independent, and the repo gates and
visual proof hold.

## Checklist

1. Diff scope (`git diff --name-status origin/main..HEAD`): PASS. Touches only
   `opencode/tui/plugin.js`, `test/opencode-tui-plugin.test.js`,
   `.agents/skills/verify-opencode-project-status/{SKILL.md,features/*,scripts/*}`,
   `README.md`, and `verification/artifacts/20261221-sidebar-integration/`. No
   host files, no out-of-scope files. Secret-pattern grep found only the word
   "tokens" in docs/tests.
2. `npm test`: PASS. 59 tests, 59 pass, 0 fail, exit 0.
3. `VERIFY_RUN_ID=20261221-verifier-sidebar-check bash .agents/skills/verify-opencode-project-status/scripts/verify.sh all`:
   PASS. Exit 0, `ASSERTIONS: 130 passed, 0 failed` (59 unit + 67 drive + 4
   visual). Fresh artifact dir removed; working tree clean.
4. Host evidence (`/usr/lib/opencode/opencode`): PASS.
   - `@184451378`: `function bi` host default sidebar component.
   - `@184452033`: `path:"sidebar.content"`; `@184452060`:
     `input(){return{sessionID:s.sessionID}}`.
   - `@183864515`: `var Rp=42` default sidebar width.
   - `@173367926`: `"session.sidebar.toggle":c("<leader>b","Toggle sidebar")`.
   - `@184460389`: `Ce=B(()=>{if(ve())return"panel";if(C()&&Le())return"sidebar";if(Se())return"terminal";if(Le())return"sidebar"})`.
   - `@184460501`: `pt=()=>{...let Ke=Ce()==="sidebar";...sidebar:Ke?"hide":"auto"...!Ke&&ve()y.close()...}`.
     Removing the plugin `session.panel` claim leaves the `"panel"` branch unused
     by this plugin while the `"sidebar"` branch renders `sidebar.content`.
5. Plugin behavior (`opencode/tui/plugin.js`, `status.js`, `compose.js`,
   `compose-dialog.js`): PASS. Slot append is `sidebar.content`; grep found no
   `session.panel`, `ui.panel`, `PANEL_NAME` outside the negative test
   assertions. `toggleProjectStatusBoard` flips a plugin-owned `collapsed`
   signal via a `WeakMap` keyed by context (`toggleProjectStatusPanel` alias)
   and does not touch host sidebar state. App-slot route effect resets
   `collapsed` to false on session routes. Compose is registered in the global
   keymap layer (`mode:"global"`, `<leader>v`) and drive proves it dispatches
   with the sidebar hidden. Diff adds no `Show`/`memo`/dynamic `insert(...)`
   child; `compose-dialog.js` attaches the ghost with static `insertNode`.
6. Fake host/drive harness and A/B: PASS. `test/opencode-tui-plugin.test.js`
   and `scripts/opencode-tui-drive.mjs` model `sidebarVisible` and host
   `toggleSidebar` (open panel closes/restores sidebar; otherwise visibility
   flips), assert no `ui.panel.open`, host `<leader>b` off/on restoration,
   `<leader>d` off/on restoration, route auto-show, and compose with sidebar
   hidden. `verify/root-cause-ab.log` shows old plugin fails
   (`old_drive_exit=1`, `SLOTS append=app,append=session.panel`,
   `missing undefined slot claim`) and new drive passes (`DRIVE_OK`).
7. Repo gates: PASS. `node enforce/evidence-check.mjs commits --repo .
   --range origin/main..HEAD --strict` -> `evidence OK`, exit 0.
   `~/.agents/skills/chief-dispatch/scripts/check-repo-ready.sh --ship .` ->
   `READY: . (ship mode)`, exit 0.
8. Visual proof: PASS.
   `verification/artifacts/20261221-sidebar-integration/visual-proof/verify-drive.png`
   exists (1380344 bytes, PNG magic `89504e470d0a1a0a`);
   `visual-proof/index.md` names what it shows, capture command, timestamp
   `2026-12-21T16:18:43Z`, and limits.
9. Branch and host state: PASS with one skipped check.
   - `git ls-remote --heads origin` has no `feat/sidebar-integration` ref; no
     push.
   - `gh pr list --head feat/sidebar-integration --state all` could not run:
     `HTTP 401: Requires authentication` (gh not authenticated). PR existence
     not independently checkable with gh here.
   - Host `~/.config/opencode/plugins/opencode-project-status` files still
     match `c7eef88`: `tui.js` equals `git show c7eef88:opencode/tui/plugin.js`;
     `status.js`, `compose.js` (with the installer import rewrite),
     `compose-dialog.js`, `suggest.js`, `runtime.js`, and `board.js` match
     `c7eef88` byte-for-byte. No host files edited.

## Skipped items

- PR existence via `gh` (unauthenticated, HTTP 401); remote heads show no
  pushed branch.
- Live OpenCode TUI/host apply remains out of scope per skill and unit
  constraints; verified through fake host and host binary evidence only.

## Blockers

None.

Evidence: artifact: verification/artifacts/20261221-sidebar-integration/verifier-report.md
Evidence: artifact: verification/artifacts/20261221-sidebar-integration/verify/root-cause-ab.log
Evidence: visual: verification/artifacts/20261221-sidebar-integration/visual-proof/verify-drive.png
Evidence: command: npm test
Evidence: command: bash .agents/skills/verify-opencode-project-status/scripts/verify.sh all
Evidence: command: node enforce/evidence-check.mjs commits --repo . --range origin/main..HEAD --strict
