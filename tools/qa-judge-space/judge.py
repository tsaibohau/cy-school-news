"""問校務答案裁判：判斷一條資訊條有沒有直接回答學生的問題。

只回傳分數（「是」減「否」的 logit），不生成文字。固定的系統說明只算一次，
之後每題從存好的狀態接著算，只多算問題和資訊條那幾十個字。
"""
import os
import threading

from llama_cpp import Llama

SYSTEM = ("你是學校規定的審核員。判斷「資料」是否直接回答了學生的「問題」。"
          "資料只要講到問題問的那件事的答案就算是；只是主題相近、講的是別的事，就算否。只回答「是」或「否」。")
PREFIX = "<|im_start|>system\n" + SYSTEM + "<|im_end|>\n<|im_start|>user\n"
SUFFIX = "<|im_end|>\n<|im_start|>assistant\n"
MAX_CHARS = 300


class Judge:
    def __init__(self, model_path, threads=None):
        self.llm = Llama(model_path=model_path, n_ctx=768, n_threads=threads or os.cpu_count(),
                         logits_all=True, verbose=False)
        self.yes = self.llm.tokenize("是".encode(), add_bos=False, special=False)[0]
        self.no = self.llm.tokenize("否".encode(), add_bos=False, special=False)[0]
        self.lock = threading.Lock()
        self.prefix = self.llm.tokenize(PREFIX.encode(), add_bos=False, special=True)
        self.llm.reset()
        self.llm.eval(self.prefix)
        self.state = self.llm.save_state()

    def score(self, question, fact):
        question = str(question)[:MAX_CHARS]
        fact = str(fact)[:MAX_CHARS]
        text = "問題：" + question + "\n資料：" + fact + "\n資料有沒有直接回答這個問題？"
        # The student's text is tokenized as plain text, so typed chat markers stay text; only the closing markers are special.
        toks = (self.llm.tokenize(text.encode(), add_bos=False, special=False)
                + self.llm.tokenize(SUFFIX.encode(), add_bos=False, special=True))
        with self.lock:
            self.llm.load_state(self.state)
            self.llm.eval(toks)
            logits = self.llm.eval_logits[-1]
            return float(logits[self.yes] - logits[self.no])
