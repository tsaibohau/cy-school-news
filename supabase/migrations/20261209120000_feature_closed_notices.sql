-- 功能關閉說明：主要管理員關掉某個功能（例如問校務）時，可以寫一句話告訴大家原因。
-- 這句話是公開的（訪客也讀得到），只有主要管理員能改；空白代表不顯示說明。
create table if not exists public.feature_notices (
  capability text primary key,
  message text not null,
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now(),
  constraint feature_notices_key_check check (
    capability in ('member_content','assistant','timetable','calendar','notifications')
  ),
  constraint feature_notices_message_check check (char_length(message) between 1 and 200)
);
alter table public.feature_notices enable row level security;
revoke all on table public.feature_notices from public, anon, authenticated;

create or replace function public.current_feature_notices()
returns table(capability text, message text)
language sql stable security definer set search_path = pg_catalog, public as $$
  select n.capability, n.message from public.feature_notices n order by n.capability
$$;
revoke all on function public.current_feature_notices() from public;
grant execute on function public.current_feature_notices() to anon, authenticated;

create or replace function public.owner_set_feature_notice(p_capability text, p_message text)
returns void language plpgsql security definer set search_path = pg_catalog, public as $$
declare actor uuid := auth.uid(); msg text;
begin
  if actor is null or not public.is_app_owner() then raise exception 'owner_required' using errcode = '42501'; end if;
  if p_capability is null or p_capability not in ('member_content','assistant','timetable','calendar','notifications') then
    raise exception 'invalid_capability' using errcode = '22023';
  end if;
  -- 換行和連續空白合成一個空格：說明只顯示成一行字。
  msg := btrim(regexp_replace(coalesce(p_message, ''), '\s+', ' ', 'g'));
  if msg = '' then
    delete from public.feature_notices where capability = p_capability;
    return;
  end if;
  if char_length(msg) > 200 then raise exception 'notice_too_long' using errcode = '22001'; end if;
  insert into public.feature_notices(capability, message, updated_by, updated_at)
  values (p_capability, msg, actor, now())
  on conflict (capability) do update
    set message = excluded.message, updated_by = excluded.updated_by, updated_at = excluded.updated_at;
end $$;
revoke all on function public.owner_set_feature_notice(text, text) from public, anon;
grant execute on function public.owner_set_feature_notice(text, text) to authenticated;
