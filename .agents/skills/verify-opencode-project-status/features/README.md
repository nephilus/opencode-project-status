# Features map

| Feature | User-visible surface | Drive command | Detailed doc |
| --- | --- | --- | --- |
| `opencode` | Installed OpenCode V2 server board plugin via fake host (tool, command, Chief gating, install/uninstall) | `verify.sh drive opencode` | `opencode-board.md` |
| `opencode-tui` | Installed OpenCode V2 TUI project-status board in the default sidebar (`sidebar.content`) and separate compose dialog via fake TUI host (`sidebar.content`/app slots, host `<leader>b` sidebar hide/show, `<leader>d` board toggle, keymap compose, compose dialog prompt autosuggestions using the session model with cursor ghost overlay and Tab/word/Esc modal keymap layer, compose select/prompt-fallback dispatch with real `{value,title}` options and session.prompt delivery=queue (no session.generate fallback) + board metadata.lastDispatch update/cancel/unmatched-warning/no-dialog/error, compose dialog prompt suggestions via the session model with cursor ghost overlay and Tab/word/Esc modal layer, custom prompt dialog with dialog-tree ghost and space/Enter key handling, theme-aware header/count/divider, tone glyphs, sequential #index plain item lines with readable base detail (bold only on header/category headings), hanging indent, wrapped project blocks with blank separators, filtering, strict narrow-width overflow management and re-wrap, missing-theme fallback, refresh, install/uninstall) | `verify.sh drive opencode-tui` | `opencode-project-status-tui.md` |
| `visual-proof` | Rendered terminal proof from real fake-host logs | `verify.sh drive visual-proof` | `SKILL.md` Visual proof section |
| repo gates | Strict evidence checker and pstack ready check | direct commands | `evidence-check.md` |

Run `VERIFY_RUN_ID=<run-id> bash .agents/skills/verify-opencode-project-status/scripts/verify.sh all` from the repository root to drive doctor, unit tests, opencode, opencode-tui, visual-proof, and cleanup.
