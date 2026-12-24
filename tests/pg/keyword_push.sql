-- 關鍵字推播的資料庫行為測試（本機 Postgres 16，假資料；不在 CI 跑）。
-- 用法：建空資料庫 → psql -v ON_ERROR_STOP=1 -f tests/pg/keyword_push.sql；任何一項不對就會停在 ERROR。
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role; end if;
end $$;
create schema private; create schema auth;
create table auth.users(id uuid primary key);
create table public.account_access(user_id uuid primary key, status text);
create table public.app_admins(user_id uuid primary key);
create table public.member_capabilities(capability text primary key, enabled boolean);
create function public.is_active_app_admin(p uuid) returns boolean language sql stable as $$ select exists (select 1 from public.app_admins where user_id = p) $$;
create table public.user_subscriptions(id uuid primary key default gen_random_uuid(), user_id uuid, keyword text, normalized_keyword text, created_at timestamptz default now(), deleted_at timestamptz);
create table public.user_push_subscriptions(id uuid primary key default gen_random_uuid(), user_id uuid, endpoint text unique, p256dh text, auth text,
  active boolean not null default true, created_at timestamptz default now(), invalidated_at timestamptz, failure_count integer not null default 0, last_failure_at timestamptz);
grant select, insert, update on public.user_push_subscriptions to authenticated;
\ir ../../supabase/migrations/20261224130000_keyword_push.sql
\ir ../../supabase/migrations/20261224130000_keyword_push.sql

insert into public.member_capabilities values ('notifications', true);
insert into public.account_access values ('00000000-0000-0000-0000-00000000000a','approved'),('00000000-0000-0000-0000-00000000000b','pending'),('00000000-0000-0000-0000-00000000000c','approved');
insert into public.user_subscriptions(user_id, keyword) values ('00000000-0000-0000-0000-00000000000a','競賽'),('00000000-0000-0000-0000-00000000000b','競賽');
insert into public.user_push_subscriptions(id, user_id, endpoint, p256dh, auth) values
  ('00000000-0000-0000-0000-0000000000a1','00000000-0000-0000-0000-00000000000a','https://push.test/a','k','a'),
  ('00000000-0000-0000-0000-0000000000b1','00000000-0000-0000-0000-00000000000b','https://push.test/b','k','a'),
  ('00000000-0000-0000-0000-0000000000c1','00000000-0000-0000-0000-00000000000c','https://push.test/c','k','a');

do $$
declare d constant uuid := '00000000-0000-0000-0000-0000000000a1'; before timestamptz; got text[];
begin
  assert (select array_agg(device_id) from public.keyword_push_devices()) = array[d], '只有已核准、有關鍵字的帳號';
  update public.member_capabilities set enabled = false;
  assert (select count(*) from public.keyword_push_devices()) = 0, '通知功能關掉就沒有人';
  insert into public.app_admins values ('00000000-0000-0000-0000-00000000000a');
  assert (select count(*) from public.keyword_push_devices()) = 1, '管理員不受這個開關影響，跟網頁一樣';
  delete from public.app_admins; update public.member_capabilities set enabled = true;

  assert public.claim_keyword_push(d, array['cysh-1','cysh-2']) @> array['cysh-1','cysh-2'], '第一次佔得到';
  assert public.claim_keyword_push(d, array['cysh-1','cysh-3']) = array['cysh-3'], '寄過的不會再佔到';
  perform public.finish_keyword_push(d, array['cysh-3'], 'retry');
  assert (select sent_ids @> array['cysh-1','cysh-2'] and not sent_ids @> array['cysh-3'] from public.keyword_push_devices()), '失敗的放回去';
  assert (select failure_count from public.user_push_subscriptions where id = d) = 1;
  perform public.finish_keyword_push(d, array['cysh-1'], 'sent');
  assert (select failure_count from public.user_push_subscriptions where id = d) = 0;

  update private.keyword_push_deliveries set sent_at = now() - interval '31 days' where announcement_id = 'cysh-1';
  perform public.claim_keyword_push(d, array['cysh-9']);
  assert not exists (select 1 from private.keyword_push_deliveries where announcement_id = 'cysh-1'), '30 天前的紀錄會清掉';

  update public.user_push_subscriptions set activated_at = '2020-01-01' where id = d;
  assert (select activated_at from public.user_push_subscriptions where id = d) > now() - interval '1 minute', '瀏覽器改不了開啟時間';
  alter table public.user_push_subscriptions disable trigger all;
  update public.user_push_subscriptions set activated_at = now() - interval '5 days' where id = d;
  alter table public.user_push_subscriptions enable trigger all;
  select activated_at into before from public.user_push_subscriptions where id = d;
  update public.user_push_subscriptions set active = true where id = d;
  assert (select activated_at from public.user_push_subscriptions where id = d) = before, '本來就開著，時間不變';
  update public.user_push_subscriptions set active = false where id = d;
  assert (select count(*) from public.keyword_push_devices()) = 0, '關掉通知就不寄';
  assert public.claim_keyword_push(d, array['cysh-10']) = array[]::text[], '寄到一半關掉，也佔不到';
  update public.user_push_subscriptions set active = true where id = d;
  assert (select activated_at from public.user_push_subscriptions where id = d) > before, '關掉再開，重新起算';

  perform public.finish_keyword_push(d, array['cysh-2'], 'invalid');
  assert (select not active and invalidated_at is not null from public.user_push_subscriptions where id = d), '失效的裝置停用';
  update public.user_push_subscriptions set active = true, invalidated_at = null where id = d;
  update public.user_subscriptions set deleted_at = now();
  assert (select count(*) from public.keyword_push_devices()) = 0, '關鍵字刪光就不寄';
end $$;

-- 登入的人照常開關自己的裝置（觸發函式不會擋），也不能自己改開啟時間
set role authenticated;
update public.user_push_subscriptions set active = false, activated_at = '2020-01-01' where endpoint = 'https://push.test/c';
update public.user_push_subscriptions set active = true, activated_at = '2020-01-01' where endpoint = 'https://push.test/c';
do $$ begin assert (select activated_at from public.user_push_subscriptions where endpoint = 'https://push.test/c') > now() - interval '1 minute'; end $$;
reset role;

-- 瀏覽器身分一律碰不到
do $$
declare who text; what text; blocked boolean;
begin
  foreach who in array array['anon','authenticated'] loop
    foreach what in array array['select * from public.keyword_push_devices()', $q$select public.claim_keyword_push('00000000-0000-0000-0000-0000000000a1', array['x'])$q$,
      $q$select public.finish_keyword_push('00000000-0000-0000-0000-0000000000a1', array['x'], 'invalid')$q$, 'select * from private.keyword_push_deliveries'] loop
      blocked := false;
      begin execute format('set local role %I', who); execute what; exception when insufficient_privilege then blocked := true; end;
      reset role;
      assert blocked, who || ' 不能執行：' || what;
    end loop;
  end loop;
end $$;
\echo keyword push database tests passed
