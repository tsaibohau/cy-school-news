"""問校務答案裁判（Hugging Face Space，免費 CPU）。

網站把「學生的問題」和「最接近的一條資訊條」送來，這裡回傳一個分數：
正數＝模型認為這條直接回答了問題，負數＝答非所問。不記錄、不儲存任何問題。

  GET  /health  → {"ready": true/false}（網站打開「問校務」時先戳一下，把睡著的 Space 叫醒）
  POST /judge   {"question": "...", "facts": ["...", ...]} → {"scores": [...], "ms": ...}
"""
import os
import re
import threading
import time

os.environ.setdefault("GRADIO_ANALYTICS_ENABLED", "False")
import gradio as gr
import uvicorn
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from huggingface_hub import hf_hub_download
from pydantic import BaseModel

from judge import Judge

MODEL_REPO = os.environ.get("JUDGE_MODEL_REPO", "unsloth/Qwen3-4B-Instruct-2507-GGUF")
MODEL_FILE = os.environ.get("JUDGE_MODEL_FILE", "Qwen3-4B-Instruct-2507-Q4_K_M.gguf")
MAX_FACTS = 3
ORIGINS = ["https://tsaibohau.github.io"]
ORIGIN_RE = r"https://cy-school-news[a-z0-9-]*\.vercel\.app"

judge = None
load_error = ""


def load():
    global judge, load_error
    try:
        judge = Judge(os.environ.get("JUDGE_MODEL_PATH") or hf_hub_download(MODEL_REPO, MODEL_FILE))
    except Exception as exc:  # reported by /health; the Space keeps serving so the site can fall back
        load_error = type(exc).__name__


threading.Thread(target=load, daemon=True).start()

app = FastAPI(docs_url=None, redoc_url=None)
app.add_middleware(CORSMiddleware, allow_origins=ORIGINS, allow_origin_regex=ORIGIN_RE,
                   allow_methods=["GET", "POST"], allow_headers=["content-type"], max_age=86400)


class JudgeIn(BaseModel):
    question: str
    facts: list[str]


@app.get("/health")
def health():
    return {"ready": judge is not None, "error": load_error}


@app.post("/judge")
def judge_route(body: JudgeIn):
    if judge is None:
        raise HTTPException(503, "warming up")
    question = re.sub(r"\s+", " ", body.question).strip()
    facts = [f for f in body.facts[:MAX_FACTS] if f.strip()]
    if not question or not facts:
        raise HTTPException(400, "question and facts required")
    t0 = time.time()
    scores = [round(judge.score(question, f), 3) for f in facts]
    return {"scores": scores, "ms": int((time.time() - t0) * 1000)}


def try_it(question, fact):
    if judge is None:
        return "模型載入中，請稍後再試。"
    s = judge.score(question, fact)
    return f"分數 {s:.2f}：" + ("有回答到" if s > 0 else "答非所問")


demo = gr.Interface(fn=try_it, inputs=[gr.Textbox(label="問題"), gr.Textbox(label="資訊條")],
                    outputs=gr.Textbox(label="判斷"), title="問校務答案裁判",
                    description="判斷一條學校規定有沒有直接回答學生的問題。不記錄任何輸入。",
                    flagging_mode="never")
app = gr.mount_gradio_app(app, demo, path="/")

if __name__ == "__main__":
    uvicorn.run(app, host="0.0.0.0", port=7860)
