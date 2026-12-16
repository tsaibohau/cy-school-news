-- 問校務答對率 85% 計畫（PROJECT_LEDGER.md 2026-12-16）：人工抽檢的資料表與函式。
-- 每一輪從 holdout（只測不看的題目）以記錄下來的亂數種子抽 20 題，用指定版本的引擎離線作答後寫進來；
-- 審核員在「管理員介面 → 審核」逐題按「答對／答錯」。連續三輪每輪至少 17 題答對才算過關。
-- 審核員＝主要管理員，或被主要管理員授予審核權的聯席管理員。
-- 題目可能含學生的真實處境，全部放在 private schema：anon／authenticated 沒有直接權限，只能透過下面的函式存取。

-- 審核員名單（主要管理員不必列，永遠可以審）。
create table if not exists private.qa_reviewers (
  user_id uuid primary key references auth.users(id) on delete cascade,
  granted_by uuid references auth.users(id) on delete set null,
  granted_at timestamptz not null default now(),
  revoked_at timestamptz
);

-- 題庫切分：dev 可以拿來分析改進，holdout 只測不看。85% 以 holdout 計。
create table if not exists private.qa_eval_split (
  question_id bigint primary key references private.qa_question_bank(id) on delete cascade,
  part text not null,
  seed bigint not null,
  created_at timestamptz not null default now(),
  constraint qa_eval_split_part check (part in ('dev', 'holdout'))
);

-- 一輪人工抽檢。
create table if not exists private.qa_review_rounds (
  id bigint generated always as identity primary key,
  seed bigint not null,
  engine_version text not null,
  draw_method text not null default '',
  note text not null default '',
  created_at timestamptz not null default now(),
  constraint qa_review_round_engine check (char_length(engine_version) between 1 and 80),
  constraint qa_review_round_draw check (char_length(draw_method) <= 200),
  constraint qa_review_round_note check (char_length(note) <= 300)
);

-- 一輪裡的每一題：當時的回答與出處（凍結，不會因為網站更新而變），加上審核結果。
create table if not exists private.qa_review_items (
  round_id bigint not null references private.qa_review_rounds(id) on delete cascade,
  question_id bigint not null references private.qa_question_bank(id) on delete cascade,
  item_no smallint not null,
  answer text not null,
  sources jsonb not null default '[]'::jsonb,
  verdict text,
  note text not null default '',
  reviewed_by uuid references auth.users(id) on delete set null,
  reviewed_at timestamptz,
  primary key (round_id, question_id),
  constraint qa_review_item_no check (item_no between 1 and 100),
  constraint qa_review_item_answer check (char_length(answer) between 1 and 4000),
  constraint qa_review_item_sources check (jsonb_typeof(sources) = 'array'),
  constraint qa_review_item_verdict check (verdict is null or verdict in ('correct', 'wrong')),
  constraint qa_review_item_note check (char_length(note) <= 300),
  constraint qa_review_item_reviewed check ((verdict is null) = (reviewed_at is null))
);
create unique index if not exists qa_review_items_no_idx on private.qa_review_items (round_id, item_no);

-- 代理（模型）評分的結果：每次全題評分一個 run_label，留下判定與理由，之後比較改版前後。
create table if not exists private.qa_agent_grades (
  run_label text not null,
  question_id bigint not null references private.qa_question_bank(id) on delete cascade,
  engine_version text not null,
  correct boolean not null,
  grade_case text not null default '',
  reason text not null default '',
  created_at timestamptz not null default now(),
  primary key (run_label, question_id),
  constraint qa_agent_grade_label check (char_length(run_label) between 1 and 80),
  constraint qa_agent_grade_case check (char_length(grade_case) <= 40),
  constraint qa_agent_grade_reason check (char_length(reason) <= 1000)
);

alter table private.qa_reviewers enable row level security;
alter table private.qa_eval_split enable row level security;
alter table private.qa_review_rounds enable row level security;
alter table private.qa_review_items enable row level security;
alter table private.qa_agent_grades enable row level security;
revoke all on table private.qa_reviewers, private.qa_eval_split, private.qa_review_rounds, private.qa_review_items, private.qa_agent_grades
  from public, anon, authenticated;
grant select, insert, update, delete on private.qa_reviewers, private.qa_eval_split, private.qa_review_rounds, private.qa_review_items, private.qa_agent_grades
  to service_role;

-- 目前登入的人能不能審：主要管理員，或有效的聯席管理員且在審核員名單裡。
create or replace function public.is_qa_reviewer()
returns boolean
language sql
stable
security definer
set search_path to 'pg_catalog', 'public', 'private'
as $function$
  select auth.uid() is not null and (
    public.is_app_owner()
    or exists (
      select 1
      from private.qa_reviewers r
      join public.app_admins a on a.user_id = r.user_id and a.revoked_at is null
      where r.user_id = auth.uid() and r.revoked_at is null
    )
  )
$function$;

-- 主要管理員：列出所有有效的管理員與是否可審。
create or replace function public.owner_list_qa_reviewers()
returns table(user_id uuid, username text, admin_role text, can_review boolean, granted_at timestamptz)
language plpgsql
stable
security definer
set search_path to 'pg_catalog', 'public', 'private'
as $function$
begin
  if auth.uid() is null or not public.is_app_owner() then
    raise exception 'owner_only' using errcode = '42501';
  end if;
  return query
    select a.user_id, coalesce(u.username, ''), a.admin_role,
      (a.admin_role = 'owner' or (r.user_id is not null and r.revoked_at is null)),
      case when r.revoked_at is null then r.granted_at end
    from public.app_admins a
    left join private.account_usernames u on u.user_id = a.user_id
    left join private.qa_reviewers r on r.user_id = a.user_id
    where a.revoked_at is null
    order by (a.admin_role = 'owner') desc, u.username nulls last;
end
$function$;

-- 主要管理員：授予或收回某位聯席管理員的審核權。
create or replace function public.owner_set_qa_reviewer(p_user_id uuid, p_allow boolean)
returns boolean
language plpgsql
volatile
security definer
set search_path to 'pg_catalog', 'public', 'private'
as $function$
declare
  caller uuid := auth.uid();
begin
  if caller is null or not public.is_app_owner() then
    raise exception 'owner_only' using errcode = '42501';
  end if;
  if not exists (select 1 from public.app_admins a where a.user_id = p_user_id and a.revoked_at is null and a.admin_role = 'co_admin') then
    raise exception 'reviewer_must_be_co_admin' using errcode = '22023';
  end if;
  if coalesce(p_allow, false) then
    insert into private.qa_reviewers (user_id, granted_by, granted_at, revoked_at)
    values (p_user_id, caller, now(), null)
    on conflict (user_id) do update set granted_by = excluded.granted_by, granted_at = now(), revoked_at = null;
  else
    update private.qa_reviewers set revoked_at = now() where user_id = p_user_id and revoked_at is null;
  end if;
  return coalesce(p_allow, false);
end
$function$;

-- 審核員：列出所有輪次與進度（新到舊）。
create or replace function public.qa_review_list_rounds()
returns table(id bigint, seed bigint, engine_version text, draw_method text, note text, created_at timestamptz,
  total integer, reviewed integer, correct integer)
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
    select r.id, r.seed, r.engine_version, r.draw_method, r.note, r.created_at,
      count(i.question_id)::integer,
      count(i.verdict)::integer,
      count(*) filter (where i.verdict = 'correct')::integer
    from private.qa_review_rounds r
    left join private.qa_review_items i on i.round_id = r.id
    group by r.id
    order by r.created_at desc, r.id desc;
end
$function$;

-- 審核員：一輪的題目、回答、出處與目前的判定。
create or replace function public.qa_review_round_items(p_round_id bigint)
returns table(question_id bigint, item_no smallint, question text, answer text, sources jsonb,
  verdict text, note text, reviewed_at timestamptz, reviewed_by_name text)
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
    select i.question_id, i.item_no, q.question, i.answer, i.sources, i.verdict, i.note, i.reviewed_at,
      coalesce(u.username, '')
    from private.qa_review_items i
    join private.qa_question_bank q on q.id = i.question_id
    left join private.account_usernames u on u.user_id = i.reviewed_by
    where i.round_id = p_round_id
    order by i.item_no;
end
$function$;

-- 審核員：判定一題（'correct'、'wrong'，或 null 收回判定）。
create or replace function public.qa_review_mark(p_round_id bigint, p_question_id bigint, p_verdict text, p_note text default '')
returns timestamptz
language plpgsql
volatile
security definer
set search_path to 'pg_catalog', 'public', 'private'
as $function$
declare
  caller uuid := auth.uid();
  saved_at timestamptz;
begin
  if not public.is_qa_reviewer() then
    raise exception 'reviewer_only' using errcode = '42501';
  end if;
  if p_verdict is not null and p_verdict not in ('correct', 'wrong') then
    raise exception 'invalid_verdict' using errcode = '22023';
  end if;
  update private.qa_review_items i set
    verdict = p_verdict,
    note = left(btrim(coalesce(p_note, '')), 300),
    reviewed_by = case when p_verdict is null then null else caller end,
    reviewed_at = case when p_verdict is null then null else now() end
  where i.round_id = p_round_id and i.question_id = p_question_id
  returning coalesce(i.reviewed_at, now()) into saved_at;
  if saved_at is null then
    raise exception 'review_item_not_found' using errcode = 'P0002';
  end if;
  return saved_at;
end
$function$;

-- 建立一輪（只給 service_role：回答由指定版本的引擎離線產生，不從瀏覽器送）。
-- p_items：[{question_id, item_no, answer, sources}]；題目必須在 holdout 裡。
create or replace function private.create_qa_review_round(p_seed bigint, p_engine_version text, p_draw_method text, p_items jsonb, p_note text default '')
returns bigint
language plpgsql
volatile
security definer
set search_path to 'pg_catalog', 'public', 'private'
as $function$
declare
  new_id bigint;
  n integer;
begin
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) not between 1 and 100 then
    raise exception 'invalid_round_items' using errcode = '22023';
  end if;
  select count(*) into n
  from jsonb_array_elements(p_items) e
  where not exists (select 1 from private.qa_eval_split s where s.question_id = (e->>'question_id')::bigint and s.part = 'holdout');
  if n > 0 then
    raise exception 'round_items_must_be_holdout' using errcode = '22023';
  end if;
  insert into private.qa_review_rounds (seed, engine_version, draw_method, note)
  values (p_seed, p_engine_version, coalesce(p_draw_method, ''), coalesce(p_note, ''))
  returning id into new_id;
  insert into private.qa_review_items (round_id, question_id, item_no, answer, sources)
  select new_id, (e->>'question_id')::bigint, (e->>'item_no')::smallint, e->>'answer', coalesce(e->'sources', '[]'::jsonb)
  from jsonb_array_elements(p_items) e;
  return new_id;
end
$function$;

revoke all on function public.is_qa_reviewer() from public, anon;
revoke all on function public.owner_list_qa_reviewers() from public, anon;
revoke all on function public.owner_set_qa_reviewer(uuid, boolean) from public, anon;
revoke all on function public.qa_review_list_rounds() from public, anon;
revoke all on function public.qa_review_round_items(bigint) from public, anon;
revoke all on function public.qa_review_mark(bigint, bigint, text, text) from public, anon;
revoke all on function private.create_qa_review_round(bigint, text, text, jsonb, text) from public, anon, authenticated;
grant execute on function public.is_qa_reviewer() to authenticated;
grant execute on function public.owner_list_qa_reviewers() to authenticated;
grant execute on function public.owner_set_qa_reviewer(uuid, boolean) to authenticated;
grant execute on function public.qa_review_list_rounds() to authenticated;
grant execute on function public.qa_review_round_items(bigint) to authenticated;
grant execute on function public.qa_review_mark(bigint, bigint, text, text) to authenticated;
grant execute on function private.create_qa_review_round(bigint, text, text, jsonb, text) to service_role;
