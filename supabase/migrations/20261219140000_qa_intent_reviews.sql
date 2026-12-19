-- 問校務「意圖卡」人工確認（PROJECT_LEDGER.md 2026-12-19）。
-- 卡片本身放在 docs/data/qa-intents/<school>.json（由手冊與處室頁整理，內容公開）；
-- 這裡只記人工確認的結果：哪張卡按了「對」或「先不要」、改了哪些欄位、備註、誰在什麼時候按的。
-- 只有 status = 'confirmed' 而且卡片內容沒變（card_hash 相同）的卡才可以被問校務拿來回答；
-- 草稿卡、先不要的卡一律不上線。
-- 每次存檔前，舊的狀態都會先複製到 qa_intent_review_log（覆寫前留備份，收回也留）。
-- 審核員和問校務人工抽檢相同：主要管理員，或被授予審核權的聯席管理員（public.is_qa_reviewer）。

create table if not exists private.qa_intent_reviews (
  school text not null,
  card_id text not null,
  status text not null,
  edits jsonb not null default '{}'::jsonb,
  note text not null default '',
  card_hash text not null,
  deck_version text not null default '',
  reviewed_by uuid references auth.users(id) on delete set null,
  reviewed_at timestamptz not null default now(),
  primary key (school, card_id),
  constraint qa_intent_review_school check (school ~ '^[a-z]{2,12}$'),
  constraint qa_intent_review_card check (card_id ~ '^[a-z][a-z0-9_]{1,63}$'),
  constraint qa_intent_review_status check (status in ('confirmed', 'held')),
  constraint qa_intent_review_edits check (jsonb_typeof(edits) = 'object' and octet_length(edits::text) <= 16000),
  constraint qa_intent_review_note check (char_length(note) <= 300),
  constraint qa_intent_review_hash check (card_hash ~ '^[0-9a-f]{8,64}$'),
  constraint qa_intent_review_deck check (char_length(deck_version) <= 80)
);

-- 備份：每次「對／改／先不要／收回」之前的那一版（第一次確認時沒有舊版，就不寫）。
create table if not exists private.qa_intent_review_log (
  id bigint generated always as identity primary key,
  school text not null,
  card_id text not null,
  action text not null,
  previous jsonb not null,
  changed_by uuid references auth.users(id) on delete set null,
  changed_at timestamptz not null default now(),
  constraint qa_intent_log_action check (action in ('overwrite', 'withdraw'))
);
create index if not exists qa_intent_review_log_card_idx on private.qa_intent_review_log (school, card_id, changed_at desc);

alter table private.qa_intent_reviews enable row level security;
alter table private.qa_intent_review_log enable row level security;
revoke all on table private.qa_intent_reviews, private.qa_intent_review_log from public, anon, authenticated;
grant select, insert, update, delete on private.qa_intent_reviews, private.qa_intent_review_log to service_role;

-- 可以改的欄位只有這些（其他欄位，例如出處、題數，只能改 JSON 檔）。
create or replace function private.qa_intent_edits_ok(p_edits jsonb)
returns boolean
language sql
immutable
set search_path to 'pg_catalog'
as $function$
  select jsonb_typeof(p_edits) = 'object'
    and octet_length(p_edits::text) <= 16000
    and not exists (
      select 1 from jsonb_each(p_edits) e
      where e.key not in ('title', 'answer', 'conditions', 'not_covered', 'questions', 'offices', 'valid_until')
        or (e.key in ('title', 'answer') and jsonb_typeof(e.value) <> 'string')
        or (e.key = 'valid_until' and jsonb_typeof(e.value) not in ('string', 'null'))
        or (e.key in ('conditions', 'not_covered', 'questions', 'offices') and jsonb_typeof(e.value) <> 'array')
    )
$function$;

-- 審核員：列出某校所有確認紀錄。
create or replace function public.qa_intent_list_reviews(p_school text default 'cysh')
returns table(card_id text, status text, edits jsonb, note text, card_hash text, deck_version text,
  reviewed_at timestamptz, reviewed_by_name text)
language plpgsql
stable
security definer
set search_path to 'pg_catalog', 'public', 'private'
as $function$
begin
  if not public.is_qa_reviewer() then
    raise exception 'reviewer_only' using errcode = '42501';
  end if;
  return query
    select r.card_id, r.status, r.edits, r.note, r.card_hash, r.deck_version, r.reviewed_at, coalesce(u.username, '')
    from private.qa_intent_reviews r
    left join private.account_usernames u on u.user_id = r.reviewed_by
    where r.school = p_school
    order by r.card_id;
end
$function$;

-- 審核員：按「對」（confirmed）、「先不要」（held），或傳 null 收回。
-- 「改」＝帶著 p_edits 按「對」或「先不要」。覆寫或收回前，舊的一版先寫進 qa_intent_review_log。
create or replace function public.qa_intent_mark(p_school text, p_card_id text, p_status text, p_edits jsonb default '{}'::jsonb,
  p_note text default '', p_card_hash text default '', p_deck_version text default '')
returns timestamptz
language plpgsql
volatile
security definer
set search_path to 'pg_catalog', 'public', 'private'
as $function$
declare
  caller uuid := auth.uid();
  old_row private.qa_intent_reviews%rowtype;
  saved_at timestamptz := now();
begin
  if not public.is_qa_reviewer() then
    raise exception 'reviewer_only' using errcode = '42501';
  end if;
  if p_status is not null and p_status not in ('confirmed', 'held') then
    raise exception 'invalid_status' using errcode = '22023';
  end if;
  if not private.qa_intent_edits_ok(coalesce(p_edits, '{}'::jsonb)) then
    raise exception 'invalid_edits' using errcode = '22023';
  end if;
  select * into old_row from private.qa_intent_reviews r where r.school = p_school and r.card_id = p_card_id for update;
  if found then
    insert into private.qa_intent_review_log (school, card_id, action, previous, changed_by)
    values (p_school, p_card_id, case when p_status is null then 'withdraw' else 'overwrite' end, to_jsonb(old_row), caller);
  end if;
  if p_status is null then
    delete from private.qa_intent_reviews r where r.school = p_school and r.card_id = p_card_id;
    return saved_at;
  end if;
  insert into private.qa_intent_reviews (school, card_id, status, edits, note, card_hash, deck_version, reviewed_by, reviewed_at)
  values (p_school, p_card_id, p_status, coalesce(p_edits, '{}'::jsonb), left(btrim(coalesce(p_note, '')), 300),
    coalesce(p_card_hash, ''), left(coalesce(p_deck_version, ''), 80), caller, saved_at)
  on conflict (school, card_id) do update set
    status = excluded.status, edits = excluded.edits, note = excluded.note, card_hash = excluded.card_hash,
    deck_version = excluded.deck_version, reviewed_by = excluded.reviewed_by, reviewed_at = excluded.reviewed_at;
  return saved_at;
end
$function$;

-- 問校務：只拿得到按過「對」的卡（卡號、改過的欄位、確認時的內容雜湊）。不回傳是誰按的、也不回傳備註。
-- 網站再比對雜湊：卡片 JSON 之後被改過的，就要重新確認才會上線。
create or replace function public.qa_intent_confirmed(p_school text default 'cysh')
returns table(card_id text, edits jsonb, card_hash text, reviewed_at timestamptz)
language sql
stable
security definer
set search_path to 'pg_catalog', 'public', 'private'
as $function$
  select r.card_id, r.edits, r.card_hash, r.reviewed_at
  from private.qa_intent_reviews r
  where r.school = p_school and r.status = 'confirmed'
  order by r.card_id
$function$;

revoke all on function private.qa_intent_edits_ok(jsonb) from public, anon, authenticated;
revoke all on function public.qa_intent_list_reviews(text) from public, anon;
revoke all on function public.qa_intent_mark(text, text, text, jsonb, text, text, text) from public, anon;
revoke all on function public.qa_intent_confirmed(text) from public;
grant execute on function public.qa_intent_list_reviews(text) to authenticated;
grant execute on function public.qa_intent_mark(text, text, text, jsonb, text, text, text) to authenticated;
grant execute on function public.qa_intent_confirmed(text) to anon, authenticated;
