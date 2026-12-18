-- 問校務評分修正②（PROJECT_LEDGER.md 2026-12-18）：人工「校準輪」。
-- 根因研究發現代理（模型）評分和人工只在 20 題上比對過，一致度 κ 約 0.2～0.4，分數不可信。
-- 校準輪從 dev（可以拿來分析的題目）抽題給審核員判，用來計算代理評分和人工評分的一致度；
-- 校準輪不計入「連續 3 輪通過」的過關判定。過關用的輪次（gate）仍然只能從 holdout 抽。

alter table private.qa_review_rounds add column if not exists kind text not null default 'gate';
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'qa_review_round_kind') then
    alter table private.qa_review_rounds add constraint qa_review_round_kind check (kind in ('gate', 'calibration'));
  end if;
end
$$;

-- 列出輪次時多回傳 kind（回傳欄位改變，需要先 drop）。
drop function if exists public.qa_review_list_rounds();
create function public.qa_review_list_rounds()
returns table(id bigint, seed bigint, engine_version text, draw_method text, note text, created_at timestamptz,
  total integer, reviewed integer, correct integer, kind text)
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
      count(*) filter (where i.verdict = 'correct')::integer,
      r.kind
    from private.qa_review_rounds r
    left join private.qa_review_items i on i.round_id = r.id
    group by r.id
    order by r.created_at desc, r.id desc;
end
$function$;
revoke all on function public.qa_review_list_rounds() from public, anon;
grant execute on function public.qa_review_list_rounds() to authenticated;

-- 建立校準輪（只給 service_role）。p_items：[{question_id, item_no, answer, sources}]；題目必須在 dev 裡。
create or replace function private.create_qa_calibration_round(p_seed bigint, p_engine_version text, p_draw_method text, p_items jsonb, p_note text default '')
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
  where not exists (select 1 from private.qa_eval_split s where s.question_id = (e->>'question_id')::bigint and s.part = 'dev');
  if n > 0 then
    raise exception 'calibration_items_must_be_dev' using errcode = '22023';
  end if;
  insert into private.qa_review_rounds (seed, engine_version, draw_method, note, kind)
  values (p_seed, p_engine_version, coalesce(p_draw_method, ''), coalesce(p_note, ''), 'calibration')
  returning id into new_id;
  insert into private.qa_review_items (round_id, question_id, item_no, answer, sources)
  select new_id, (e->>'question_id')::bigint, (e->>'item_no')::smallint, e->>'answer', coalesce(e->'sources', '[]'::jsonb)
  from jsonb_array_elements(p_items) e;
  return new_id;
end
$function$;
revoke all on function private.create_qa_calibration_round(bigint, text, text, jsonb, text) from public, anon, authenticated;
grant execute on function private.create_qa_calibration_round(bigint, text, text, jsonb, text) to service_role;
