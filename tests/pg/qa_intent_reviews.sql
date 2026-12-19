-- 問校務意圖卡確認的資料庫行為測試（本機 Postgres 16；不在 CI 跑，CI 跑 supabase/tests/database/qa_intent_reviews.test.sql）。
-- 用法：建空資料庫 → psql -f tests/pg/qa_intent_reviews.sql（會依序載入題庫、審核、意圖卡三支 migration 再跑測試）。
-- 預期：每個 should_fail 都是 ERROR；覆寫和收回前都留下備份；anon 只看得到按過「對」的卡。
\set ON_ERROR_STOP 1
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role; end if;
end $$;
create schema private; create schema auth;
create table auth.users(id uuid primary key);
create table public.app_admins(user_id uuid primary key, admin_role text, revoked_at timestamptz);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
create function public.is_app_owner() returns boolean language sql stable security definer set search_path = pg_catalog, public as $$ select exists (select 1 from public.app_admins where user_id = auth.uid() and admin_role='owner' and revoked_at is null) $$;
grant usage on schema auth, public to anon, authenticated; grant execute on function auth.uid() to anon, authenticated;
create table private.account_usernames(user_id uuid primary key references auth.users(id), username text);
grant usage on schema private to service_role;
\ir ../../supabase/migrations/20261214100000_qa_question_bank.sql
\ir ../../supabase/migrations/20261216120000_qa_review_rounds.sql
\ir ../../supabase/migrations/20261219140000_qa_intent_reviews.sql
\set ON_ERROR_STOP 0
insert into auth.users values ('00000000-0000-0000-0000-00000000000a'),('00000000-0000-0000-0000-0000000000c1'),('00000000-0000-0000-0000-0000000000ee');
insert into private.account_usernames values ('00000000-0000-0000-0000-00000000000a','owner1'),('00000000-0000-0000-0000-0000000000c1','coa');
insert into public.app_admins values ('00000000-0000-0000-0000-00000000000a','owner',null),('00000000-0000-0000-0000-0000000000c1','co_admin',null);
-- anon
set role anon; select set_config('test.uid','',false);
select * from public.qa_intent_list_reviews('cysh') as anon_list_should_fail;
select public.qa_intent_mark('cysh','fac_repair','confirmed') as anon_mark_should_fail;
select count(*) from private.qa_intent_reviews as anon_table_should_fail;
select count(*) as anon_confirmed_zero from public.qa_intent_confirmed('cysh');
reset role;
-- member, co-admin without review right
set role authenticated; select set_config('test.uid','00000000-0000-0000-0000-0000000000ee',false);
select public.qa_intent_mark('cysh','fac_repair','confirmed','{}'::jsonb,'','0123456789abcdef','d1') as member_mark_should_fail;
select set_config('test.uid','00000000-0000-0000-0000-0000000000c1',false);
select * from public.qa_intent_list_reviews('cysh') as c1_list_should_fail;
-- owner
select set_config('test.uid','00000000-0000-0000-0000-00000000000a',false);
select public.qa_intent_mark('cysh','fac_repair','maybe','{}'::jsonb,'','0123456789abcdef','d1') as bad_status_should_fail;
select public.qa_intent_mark('cysh','fac_repair','confirmed','{"fact_refs":[]}'::jsonb,'','0123456789abcdef','d1') as bad_field_should_fail;
select public.qa_intent_mark('cysh','fac_repair','confirmed','{"answer":3}'::jsonb,'','0123456789abcdef','d1') as bad_type_should_fail;
select public.qa_intent_mark('cysh','fac_repair','confirmed','{}'::jsonb,'','','d1') as missing_hash_should_fail;
select public.qa_intent_mark('cysh','Bad Id','confirmed','{}'::jsonb,'','0123456789abcdef','d1') as bad_card_should_fail;
select public.qa_intent_mark('cysh','fac_repair','held','{}'::jsonb,'先等等','0123456789abcdef','d1') is not null as held;
select public.qa_intent_mark('cysh','fac_repair','confirmed','{"answer":"改過","offices":["office_general_affairs"],"valid_until":null}'::jsonb,'','0123456789abcdef','d1') is not null as confirmed;
select public.qa_intent_mark('cysh','food_coop','held','{}'::jsonb,'等回覆','00000000aaaaaaaa','d1') is not null as held2;
select card_id, status, edits, note, reviewed_by_name from public.qa_intent_list_reviews('cysh');
reset role;
-- anon gate: only confirmed, no reviewer identity
set role anon; select set_config('test.uid','',false);
select * from public.qa_intent_confirmed('cysh');
reset role;
-- owner grants c1, c1 withdraws fac_repair
set role authenticated; select set_config('test.uid','00000000-0000-0000-0000-00000000000a',false);
select public.owner_set_qa_reviewer('00000000-0000-0000-0000-0000000000c1', true) as grant_c1;
select set_config('test.uid','00000000-0000-0000-0000-0000000000c1',false);
select public.qa_intent_mark('cysh','fac_repair',null) is not null as withdrawn;
reset role;
set role anon; select set_config('test.uid','',false);
select count(*) as anon_confirmed_after_withdraw from public.qa_intent_confirmed('cysh');
reset role;
-- backups: held → overwrite, confirmed → withdraw
select card_id, action, previous->>'status' as prev_status, previous->'edits' as prev_edits from private.qa_intent_review_log order by id;
