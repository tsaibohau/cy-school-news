"""問校務答案裁判（Hugging Face Space，ZeroGPU）。

網站把「學生的問題」和最接近的幾條資訊條送來，這裡回傳每條一個分數：
正數＝模型認為這條直接回答了問題，負數＝答非所問。只算一次前向傳遞，不生成文字；
不記錄、不儲存任何問題。

Gradio API：/judge（question: str, facts: 以換行分隔的資訊條，最多 3 條）→ {"scores": [...]}
"""
import os

os.environ.setdefault("GRADIO_ANALYTICS_ENABLED", "False")

import gradio as gr
import spaces
import torch
from transformers import AutoModelForCausalLM, AutoTokenizer

MODEL = os.environ.get("JUDGE_MODEL", "Qwen/Qwen3-4B-Instruct-2507")
SYSTEM = ("你是學校規定的審核員。判斷「資料」是否直接回答了學生的「問題」。"
          "資料只要講到問題問的那件事的答案就算是；只是主題相近、講的是別的事，就算否。只回答「是」或「否」。")
MAX_CHARS = 300
MAX_FACTS = 3

tok = AutoTokenizer.from_pretrained(MODEL)
model = AutoModelForCausalLM.from_pretrained(MODEL, torch_dtype=torch.bfloat16)
model.to("cuda")
model.eval()

PREFIX = tok("<|im_start|>system\n" + SYSTEM + "<|im_end|>\n<|im_start|>user\n", add_special_tokens=False).input_ids
SUFFIX = tok("<|im_end|>\n<|im_start|>assistant\n", add_special_tokens=False).input_ids
YES = tok("是", add_special_tokens=False).input_ids[0]
NO = tok("否", add_special_tokens=False).input_ids[0]
PAD = tok.pad_token_id if tok.pad_token_id is not None else tok.eos_token_id


def encode(question, fact):
    text = "問題：" + question + "\n資料：" + fact + "\n資料有沒有直接回答這個問題？"
    # The student's text is tokenized as plain text: typed chat markers must not become special tokens.
    body = tok(text, add_special_tokens=False, split_special_tokens=True).input_ids
    return PREFIX + body + SUFFIX


@spaces.GPU(duration=15)
def scores_for(rows):
    width = max(len(r) for r in rows)
    ids = torch.tensor([[PAD] * (width - len(r)) + r for r in rows], device="cuda")
    mask = torch.tensor([[0] * (width - len(r)) + [1] * len(r) for r in rows], device="cuda")
    with torch.no_grad():
        logits = model(input_ids=ids, attention_mask=mask).logits[:, -1, :].float()
    return (logits[:, YES] - logits[:, NO]).tolist()


def judge(question, facts):
    question = " ".join(str(question or "").split())[:MAX_CHARS]
    facts = [f.strip()[:MAX_CHARS] for f in str(facts or "").split("\n") if f.strip()][:MAX_FACTS]
    if not question or not facts:
        return {"scores": []}
    return {"scores": [round(s, 3) for s in scores_for([encode(question, f) for f in facts])]}


demo = gr.Interface(
    fn=judge,
    inputs=[gr.Textbox(label="問題"), gr.Textbox(label="資訊條（一行一條，最多 3 條）", lines=3)],
    outputs=gr.JSON(label="分數（正數＝有回答到）"),
    title="問校務答案裁判",
    description="判斷學校規定有沒有直接回答學生的問題。不記錄任何輸入。",
    flagging_mode="never",
    api_name="judge",
)

if __name__ == "__main__":
    demo.queue(max_size=20).launch()
