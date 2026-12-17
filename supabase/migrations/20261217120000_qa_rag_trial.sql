-- 問校務「AI 試寫版」管理員試用：每位管理員每天的用量。
-- 只記 user_id、日期、次數與 Cloudflare 回報的 neurons；不存問題或回答。
-- 只有 qa-rag 邊緣函式（帶著管理員自己的登入）會呼叫 qa_rag_take_quota；一般會員與訪客一律被擋。

create table if not exists private.qa_rag_usage (
  user_id uuid not null,
  day date not null,
  calls integer not null default 0,
  neurons numeric not null default 0,
  updated_at timestamptz not null default now(),
  primary key (user_id, day),
  constraint qa_rag_usage_counts check (calls >= 0 and neurons >= 0)
);

alter table private.qa_rag_usage enable row level security;
revoke all on table private.qa_rag_usage from public, anon, authenticated;
grant select, insert, update, delete on private.qa_rag_usage to service_role;

-- 先扣一次額度再呼叫模型。回傳扣完後今天還剩幾次；不是管理員或用完了就丟錯誤。日期以台灣時間為準。
create or replace function public.qa_rag_take_quota(p_limit integer default 50)
returns integer
language plpgsql
volatile
security definer
set search_path to 'pg_catalog', 'private', 'public'
as $function$
declare
  me uuid := auth.uid();
  today date := (now() at time zone 'Asia/Taipei')::date;
  cap integer := least(greatest(coalesce(p_limit, 50), 1), 50);
  used integer;
begin
  if me is null or not public.is_app_admin() then
    raise exception 'admin_only' using errcode = '42501';
  end if;
  insert into private.qa_rag_usage as u (user_id, day, calls, updated_at)
  values (me, today, 1, now())
  on conflict (user_id, day) do update
    set calls = u.calls + 1, updated_at = now()
    where u.calls < cap
  returning calls into used;
  if used is null then
    raise exception 'quota_exceeded' using errcode = 'P0001';
  end if;
  return cap - used;
end
$function$;

-- 呼叫完把 Cloudflare 回報的 neurons 記上去（失敗也不影響回答）。
create or replace function public.qa_rag_record_neurons(p_neurons numeric)
returns void
language plpgsql
volatile
security definer
set search_path to 'pg_catalog', 'private', 'public'
as $function$
begin
  if auth.uid() is null or not public.is_app_admin() then
    raise exception 'admin_only' using errcode = '42501';
  end if;
  update private.qa_rag_usage
    set neurons = neurons + least(greatest(coalesce(p_neurons, 0), 0), 1000), updated_at = now()
    where user_id = auth.uid() and day = (now() at time zone 'Asia/Taipei')::date;
end
$function$;

revoke all on function public.qa_rag_take_quota(integer) from public, anon;
revoke all on function public.qa_rag_record_neurons(numeric) from public, anon;
grant execute on function public.qa_rag_take_quota(integer) to authenticated;
grant execute on function public.qa_rag_record_neurons(numeric) to authenticated;
