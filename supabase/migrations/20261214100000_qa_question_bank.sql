-- 問校務題庫（真人提問）：主要管理員（owner）在正式站「管理員介面 → 問校務題庫」輸入真人想出的問題，
-- 之後由模型對照官方文件標記答案、主要管理員抽檢，通過後才拿去訓練排序與回答判斷（PROJECT_LEDGER.md 2026-12-14）。
-- 題目可能含學生的真實處境，所以跟分類標記一樣放在 private schema：anon／authenticated 沒有直接權限，
-- 只能透過下面四個 owner 專用函式存取。題目原文不進公開的 repo。

create table if not exists private.qa_question_bank (
  id bigint generated always as identity primary key,
  question text not null,
  question_key text not null,
  category text not null default '未分類',
  batch text not null default '',
  note text not null default '',
  created_by uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint qa_question_text check (char_length(btrim(question)) between 2 and 200),
  constraint qa_question_key_shape check (char_length(question_key) between 1 and 200),
  constraint qa_question_category check (category in ('未分類', '校規手冊', '公告活動', '學校資訊', '可能沒有答案')),
  constraint qa_question_batch check (char_length(batch) <= 40),
  constraint qa_question_note check (char_length(note) <= 300)
);

-- 同一題只收一次：比對時忽略空白、標點與英文大小寫（docs/question-bank.js 的 keyOf 用同樣的規則先在畫面上提示）。
create unique index if not exists qa_question_bank_key_idx on private.qa_question_bank (question_key);
create index if not exists qa_question_bank_created_idx on private.qa_question_bank (created_at, id);

alter table private.qa_question_bank enable row level security;
revoke all on table private.qa_question_bank from public, anon, authenticated;
grant select, insert, update, delete on private.qa_question_bank to service_role;

create or replace function private.qa_question_key(p_question text)
returns text
language sql
immutable
set search_path to 'pg_catalog'
as $function$
  select regexp_replace(lower(coalesce(p_question, '')), '[[:space:][:punct:]　，。、？！：；「」『』（）《》〈〉…～—・·．]+', '', 'g')
$function$;

-- 明顯的個人資料（Email、手機或市話、身分證字號、學號一類的長數字）一律拒收；畫面上也會先擋。
create or replace function private.qa_question_has_personal_data(p_question text)
returns boolean
language sql
immutable
set search_path to 'pg_catalog'
as $function$
  select coalesce(p_question, '') ~* '[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}'
      or coalesce(p_question, '') ~ '(^|[^0-9])09[0-9]{2}[- ]?[0-9]{3}[- ]?[0-9]{3}([^0-9]|$)'
      or coalesce(p_question, '') ~ '(^|[^0-9])0[2-8][- ]?[0-9]{3,4}[- ]?[0-9]{3,4}([^0-9]|$)'
      or coalesce(p_question, '') ~ '(^|[^A-Za-z0-9])[A-Z][12][0-9]{8}([^0-9]|$)'
      or coalesce(p_question, '') ~ '[0-9]{6,}'
$function$;

-- 一次存多題（一行一題）。重複的題目略過；回傳新增幾題、略過幾題。
create or replace function public.owner_add_qa_questions(
  p_questions text[],
  p_category text default '未分類',
  p_batch text default '',
  p_note text default ''
)
returns table(added integer, duplicates integer)
language plpgsql
volatile
security definer
set search_path to 'pg_catalog', 'public', 'private'
as $function$
declare
  caller uuid := auth.uid();
  q text;
  n_added integer := 0;
  n_dup integer := 0;
begin
  if caller is null or not public.is_app_owner() then
    raise exception 'owner_only' using errcode = '42501';
  end if;
  if p_questions is null or cardinality(p_questions) not between 1 and 200 then
    raise exception 'invalid_question_count' using errcode = '22023';
  end if;
  foreach q in array p_questions loop
    q := btrim(coalesce(q, ''));
    if private.qa_question_has_personal_data(q) then
      raise exception 'personal_data' using errcode = '22023';
    end if;
    insert into private.qa_question_bank (question, question_key, category, batch, note, created_by)
    values (q, private.qa_question_key(q), coalesce(p_category, '未分類'), btrim(coalesce(p_batch, '')), btrim(coalesce(p_note, '')), caller)
    on conflict (question_key) do nothing;
    if found then n_added := n_added + 1; else n_dup := n_dup + 1; end if;
  end loop;
  return query select n_added, n_dup;
end
$function$;

-- 改一題（題目文字、分類、備註）。
create or replace function public.owner_update_qa_question(
  p_id bigint,
  p_question text,
  p_category text,
  p_note text default ''
)
returns timestamptz
language plpgsql
volatile
security definer
set search_path to 'pg_catalog', 'public', 'private'
as $function$
declare
  caller uuid := auth.uid();
  saved_at timestamptz;
  q text := btrim(coalesce(p_question, ''));
begin
  if caller is null or not public.is_app_owner() then
    raise exception 'owner_only' using errcode = '42501';
  end if;
  if private.qa_question_has_personal_data(q) then
    raise exception 'personal_data' using errcode = '22023';
  end if;
  update private.qa_question_bank t set
    question = q,
    question_key = private.qa_question_key(q),
    category = coalesce(p_category, t.category),
    note = btrim(coalesce(p_note, '')),
    updated_at = now()
  where t.id = p_id
  returning t.updated_at into saved_at;
  if saved_at is null then
    raise exception 'question_not_found' using errcode = 'P0002';
  end if;
  return saved_at;
end
$function$;

-- 刪一題。
create or replace function public.owner_delete_qa_question(p_id bigint)
returns boolean
language plpgsql
volatile
security definer
set search_path to 'pg_catalog', 'public', 'private'
as $function$
begin
  if auth.uid() is null or not public.is_app_owner() then
    raise exception 'owner_only' using errcode = '42501';
  end if;
  delete from private.qa_question_bank t where t.id = p_id;
  return found;
end
$function$;

-- 列出題目（舊到新，分頁）。
create or replace function public.owner_list_qa_questions(page_size integer default 1000, page_offset integer default 0)
returns table(id bigint, question text, category text, batch text, note text, created_at timestamptz, updated_at timestamptz)
language plpgsql
stable
security definer
set search_path to 'pg_catalog', 'public', 'private'
as $function$
begin
  if auth.uid() is null or not public.is_app_owner() then
    raise exception 'owner_only' using errcode = '42501';
  end if;
  if page_size not between 1 and 1000 or page_offset not between 0 and 1000000 then
    raise exception 'invalid_question_page' using errcode = '22023';
  end if;
  return query
    select t.id, t.question, t.category, t.batch, t.note, t.created_at, t.updated_at
    from private.qa_question_bank t
    order by t.created_at, t.id
    limit page_size offset page_offset;
end
$function$;

revoke all on function private.qa_question_key(text) from public, anon, authenticated;
revoke all on function private.qa_question_has_personal_data(text) from public, anon, authenticated;
revoke all on function public.owner_add_qa_questions(text[], text, text, text) from public, anon;
revoke all on function public.owner_update_qa_question(bigint, text, text, text) from public, anon;
revoke all on function public.owner_delete_qa_question(bigint) from public, anon;
revoke all on function public.owner_list_qa_questions(integer, integer) from public, anon;
grant execute on function public.owner_add_qa_questions(text[], text, text, text) to authenticated;
grant execute on function public.owner_update_qa_question(bigint, text, text, text) to authenticated;
grant execute on function public.owner_delete_qa_question(bigint) to authenticated;
grant execute on function public.owner_list_qa_questions(integer, integer) to authenticated;
