-- 網站瀏覽計數器。
-- 只存「每天的總數」：瀏覽次數（每次開站算一次，同一個分頁 30 分鐘內重整不重算）與訪客數（同一台裝置一天只算一次）。
-- 不存 IP、裝置編號、帳號、網址或任何能認出個人的資料；「今天算過沒」由瀏覽器自己記在 localStorage。
-- 任何人都能呼叫 record_site_visit（未登入的訪客也要算），所以數字是「大約」而不是稽核用的精確值。
-- 只有管理員能讀統計。

create table if not exists private.site_visit_daily (
  day date primary key,
  views bigint not null default 0,
  visitors bigint not null default 0,
  updated_at timestamptz not null default now(),
  constraint site_visit_counts check (views >= 0 and visitors >= 0)
);

alter table private.site_visit_daily enable row level security;
revoke all on table private.site_visit_daily from public, anon, authenticated;
grant select, insert, update, delete on private.site_visit_daily to service_role;

-- 記一次瀏覽。p_new_visitor = 這台裝置今天第一次來。日期以台灣時間為準。
create or replace function public.record_site_visit(p_new_visitor boolean default false)
returns void
language plpgsql
volatile
security definer
set search_path to 'pg_catalog', 'private'
as $function$
declare
  today date := (now() at time zone 'Asia/Taipei')::date;
  add_visitor bigint := case when coalesce(p_new_visitor, false) then 1 else 0 end;
begin
  insert into private.site_visit_daily as t (day, views, visitors, updated_at)
  values (today, 1, add_visitor, now())
  on conflict (day) do update
    set views = t.views + 1,
        visitors = t.visitors + add_visitor,
        updated_at = now();
end
$function$;

-- 管理員讀最近 p_days 天（含今天）的每日數字，沒有人來的日子補 0；外加全部累計。
create or replace function public.admin_site_visit_stats(p_days integer default 30)
returns table(day date, views bigint, visitors bigint, total_views bigint, total_visitors bigint, first_day date)
language plpgsql
stable
security definer
set search_path to 'pg_catalog', 'public', 'private'
as $function$
declare
  today date := (now() at time zone 'Asia/Taipei')::date;
  tv bigint;
  tvis bigint;
  fd date;
begin
  if auth.uid() is null or not public.is_app_admin() then
    raise exception 'admin_only' using errcode = '42501';
  end if;
  if p_days is null or p_days not between 1 and 366 then
    raise exception 'invalid_visit_days' using errcode = '22023';
  end if;
  select coalesce(sum(s.views), 0), coalesce(sum(s.visitors), 0), min(s.day)
    into tv, tvis, fd
    from private.site_visit_daily s;
  return query
    select g.d::date, coalesce(s.views, 0)::bigint, coalesce(s.visitors, 0)::bigint, tv, tvis, fd
    from generate_series(today - (p_days - 1), today, interval '1 day') as g(d)
    left join private.site_visit_daily s on s.day = g.d::date
    order by g.d;
end
$function$;

revoke all on function public.record_site_visit(boolean) from public;
revoke all on function public.admin_site_visit_stats(integer) from public, anon;
grant execute on function public.record_site_visit(boolean) to anon, authenticated;
grant execute on function public.admin_site_visit_stats(integer) to authenticated;
