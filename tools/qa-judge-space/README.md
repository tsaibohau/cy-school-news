---
title: 問校務答案裁判
emoji: ⚖️
colorFrom: blue
colorTo: gray
sdk: gradio
sdk_version: 6.33.1
python_version: "3.10"
app_file: app.py
pinned: false
license: apache-2.0
short_description: 判斷學校規定有沒有直接回答學生的問題
---

# 問校務答案裁判

嘉中校園資訊網站「問校務」的輔助服務。網站先用瀏覽器裡的小模型找到最接近的一條「資訊條」（學生手冊與學校網頁整理成的一句話），再把問題和這條送來這裡，由 Qwen3-4B-Instruct-2507（Apache-2.0，ZeroGPU）判斷它有沒有直接回答問題，避免答非所問。

- 只回傳分數，不生成文字，不記錄、不儲存任何問題。
- 網站透過 Gradio API `/judge` 呼叫（問題、以換行分隔的資訊條），回傳 `{"scores": [...]}`。
- 這個 Space 沒有回應時，網站照原本的方式回答。
- 程式碼放在 GitHub 的 `tools/qa-judge-space/`，由 GitHub Actions 同步到這裡。
