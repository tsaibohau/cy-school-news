# agents/board — 認領表 / Claim board

這個分支只放 AI 代理（和人）的工作認領檔，**永遠不合併進 main**。規則在 main 的 `AGENT_COLLAB.md`。

- `claims/`：還有效的認領，一件工作一個 `.yml`。
- `claims/done/`：已完成或放棄的認領。
- `handoff/`：交接筆記（不寫題目原文、個資、密鑰）。

This branch holds work claims only and is never merged into main. Rules: `AGENT_COLLAB.md` on main.
Before you start: read every file in `claims/`; if an exclusive claim or an open PR touches your paths, do not start.

- **Dot 必讀**：`handoff/DOT_RULES.md`（專案說明、鐵則、工作流程、開工清單）。
- 分工：Claude × Dot 的分法見 `handoff/claude-dot-split.md`（Split between Claude and Dot）。
