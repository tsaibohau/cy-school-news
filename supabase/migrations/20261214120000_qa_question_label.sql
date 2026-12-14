-- 問校務題庫的標記：每題的回應類型、信心、建議回答、出處與原文引句、抽檢狀態。
-- 題庫第一批 100 題由模型對照學校官方文件標記、主要管理員抽檢通過（PROJECT_LEDGER.md 2026-12-14），
-- 抽檢通過的才拿去訓練意圖分類與回答判斷。跟題庫一樣放在 private schema：anon／authenticated 沒有任何權限。

create table if not exists private.qa_question_label (
  question_id bigint primary key references private.qa_question_bank(id) on delete cascade,
  response_type text not null,
  confidence text not null,
  answer text not null,
  sources jsonb not null default '[]'::jsonb,
  quote text not null default '',
  note text not null default '',
  label_batch text not null default '',
  review_status text not null default '待抽檢',
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint qa_label_type check (response_type in ('有答案', '沒有答案', '範圍外', '閒聊', '防範-緊急', '防範-不當請求', '防範-辱罵挑釁')),
  constraint qa_label_confidence check (confidence in ('高', '中', '低')),
  constraint qa_label_answer check (char_length(btrim(answer)) between 1 and 2000),
  constraint qa_label_sources check (jsonb_typeof(sources) = 'array'),
  constraint qa_label_quote check (char_length(quote) <= 1000),
  constraint qa_label_note check (char_length(note) <= 500),
  constraint qa_label_batch check (char_length(label_batch) <= 40),
  constraint qa_label_review check (review_status in ('待抽檢', '抽檢通過', '需修正')),
  constraint qa_label_reviewed_at check ((review_status = '待抽檢') = (reviewed_at is null))
);

create index if not exists qa_question_label_review_idx on private.qa_question_label (review_status, response_type);

alter table private.qa_question_label enable row level security;
revoke all on table private.qa_question_label from public, anon, authenticated;
grant select, insert, update, delete on private.qa_question_label to service_role;
