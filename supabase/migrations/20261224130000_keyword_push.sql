-- 關鍵字推播：網頁關著也能收到符合關鍵字的新公告。
-- 不用 pg_cron：每次抓完公告，GitHub Actions 呼叫 Edge Function `keyword-push` 一次。
-- 這裡只加寄送紀錄和三支只給 service_role 用的函式；瀏覽器讀不到、也改不了寄送紀錄。

-- 這台裝置從什麼時候開始收通知。由資料庫蓋時間，不收瀏覽器送來的值，
-- 所以第一次開啟（或關掉再開）不會一次收到開啟前的舊公告。
alter table public.user_push_subscriptions
  add column if not exists activated_at timestamptz not null default now();

create or replace function private.stamp_push_activation()
returns trigger language plpgsql set search_path = pg_catalog as $$
begin
  if tg_op = 'INSERT' then
    new.activated_at := now();
  elsif new.active and new.invalidated_at is null
        and (not old.active or old.invalidated_at is not null or new.user_id <> old.user_id) then
    new.activated_at := now();
  else
    new.activated_at := old.activated_at;
  end if;
  return new;
end $$;
revoke all on function private.stamp_push_activation() from public, anon, authenticated;
drop trigger if exists user_push_subscriptions_stamp_activation on public.user_push_subscriptions;
create trigger user_push_subscriptions_stamp_activation
  before insert or update on public.user_push_subscriptions
  for each row execute function private.stamp_push_activation();

create table if not exists private.keyword_push_deliveries (
  push_subscription_id uuid not null references public.user_push_subscriptions(id) on delete cascade,
  announcement_id text not null check (char_length(announcement_id) between 1 and 180),
  sent_at timestamptz not null default now(),
  primary key (push_subscription_id, announcement_id)
);
alter table private.keyword_push_deliveries enable row level security;
revoke all on table private.keyword_push_deliveries from public, anon, authenticated;

-- 現在可以收通知的裝置：帳號已核准、「通知」功能有開、裝置沒關也沒失效、至少有一個關鍵字。
create or replace function public.keyword_push_devices()
returns table(device_id uuid, endpoint text, p256dh text, auth text, activated_at timestamptz, keywords jsonb, sent_ids text[])
language sql stable security definer set search_path = pg_catalog, public, private as $$
  select s.id, s.endpoint, s.p256dh, s.auth, s.activated_at, k.keywords,
         coalesce((select array_agg(d.announcement_id) from private.keyword_push_deliveries d
                   where d.push_subscription_id = s.id), array[]::text[])
  from public.user_push_subscriptions s
  join public.account_access a on a.user_id = s.user_id and a.status = 'approved'
  cross join lateral (
    select jsonb_agg(jsonb_build_object('keyword', u.keyword, 'since', least(u.created_at, now()))) as keywords
    from public.user_subscriptions u
    where u.user_id = s.user_id and u.deleted_at is null
  ) k
  where s.active and s.invalidated_at is null and k.keywords is not null
    and (public.is_active_app_admin(s.user_id)
      or coalesce((select m.enabled from public.member_capabilities m where m.capability = 'notifications'), false))
$$;

-- 寄之前先佔住這幾則：兩次執行撞在一起時，同一則只有一邊寄得出去。順便刪掉 30 天前的紀錄。
create or replace function public.claim_keyword_push(p_device uuid, p_ids text[])
returns text[] language plpgsql security definer set search_path = pg_catalog, public, private as $$
declare claimed text[];
begin
  if p_ids is null or cardinality(p_ids) not between 1 and 300 then
    raise exception 'invalid_keyword_push_items' using errcode = '22023';
  end if;
  delete from private.keyword_push_deliveries where push_subscription_id = p_device and sent_at < now() - interval '30 days';
  with added as (
    insert into private.keyword_push_deliveries (push_subscription_id, announcement_id)
    select s.id, item from public.user_push_subscriptions s cross join unnest(p_ids) item
    where s.id = p_device and s.active and s.invalidated_at is null
    on conflict do nothing returning announcement_id
  ) select coalesce(array_agg(announcement_id), array[]::text[]) into claimed from added;
  return claimed;
end $$;

-- 寄完回報。sent：清掉失敗次數；retry：放掉這幾則，下次再寄；invalid：這台裝置已經失效，停用。
create or replace function public.finish_keyword_push(p_device uuid, p_ids text[], p_outcome text)
returns void language plpgsql security definer set search_path = pg_catalog, public, private as $$
begin
  if p_outcome = 'sent' then
    update public.user_push_subscriptions set failure_count = 0 where id = p_device and failure_count <> 0;
  elsif p_outcome = 'retry' then
    delete from private.keyword_push_deliveries where push_subscription_id = p_device and announcement_id = any(p_ids);
    update public.user_push_subscriptions set failure_count = failure_count + 1, last_failure_at = now() where id = p_device;
  elsif p_outcome = 'invalid' then
    update public.user_push_subscriptions set active = false, invalidated_at = now(), last_failure_at = now() where id = p_device;
  else
    raise exception 'invalid_keyword_push_outcome' using errcode = '22023';
  end if;
end $$;

revoke all on function public.keyword_push_devices() from public, anon, authenticated;
revoke all on function public.claim_keyword_push(uuid, text[]) from public, anon, authenticated;
revoke all on function public.finish_keyword_push(uuid, text[], text) from public, anon, authenticated;
grant execute on function public.keyword_push_devices() to service_role;
grant execute on function public.claim_keyword_push(uuid, text[]) to service_role;
grant execute on function public.finish_keyword_push(uuid, text[], text) to service_role;
