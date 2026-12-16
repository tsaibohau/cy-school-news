-- 問校務人工抽檢的資料庫行為測試（本機 Postgres 16；不在 CI 跑）。
-- 用法：建空資料庫 → psql -f tests/pg/qa_review_rounds.sql（會依序載入題庫與審核兩支 migration 再跑測試）。
-- 預期：每個 should_fail 都是 ERROR；c1 被授予後才看得到題目並能標記；收回後失去權限。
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
\set ON_ERROR_STOP 0
-- users: o owner, c1 co-admin granted later, c2 co-admin never, m member
insert into auth.users values ('00000000-0000-0000-0000-00000000000a'),('00000000-0000-0000-0000-0000000000c1'),('00000000-0000-0000-0000-0000000000c2'),('00000000-0000-0000-0000-0000000000ee');
insert into private.account_usernames values ('00000000-0000-0000-0000-00000000000a','owner1'),('00000000-0000-0000-0000-0000000000c1','coa'),('00000000-0000-0000-0000-0000000000c2','cob');
insert into public.app_admins values ('00000000-0000-0000-0000-00000000000a','owner',null),('00000000-0000-0000-0000-0000000000c1','co_admin',null),('00000000-0000-0000-0000-0000000000c2','co_admin',null);
insert into private.qa_question_bank(question,question_key,created_by) select 'q'||g, 'k'||g, '00000000-0000-0000-0000-00000000000a' from generate_series(1,5) g;
insert into private.qa_eval_split select id, case when id<=3 then 'holdout' else 'dev' end, 20261216 from private.qa_question_bank;
-- service role creates round: dev item must be refused
set role service_role;
select private.create_qa_review_round(1, 'v1', 'mulberry32', '[{"question_id":4,"item_no":1,"answer":"a"}]'::jsonb) as should_fail;
select private.create_qa_review_round(1, 'v1', 'mulberry32', '[{"question_id":1,"item_no":1,"answer":"a1","sources":["s"]},{"question_id":2,"item_no":2,"answer":"a2"}]'::jsonb) as round_id;
reset role;
-- anon
set role anon; select set_config('test.uid','',false);
select public.qa_review_list_rounds() as anon_should_fail;
select count(*) from private.qa_review_items as anon_table_should_fail;
reset role;
-- member (authenticated non-admin)
set role authenticated; select set_config('test.uid','00000000-0000-0000-0000-0000000000ee',false);
select public.is_qa_reviewer() as member_is_reviewer;
select * from public.qa_review_list_rounds() as member_should_fail;
select public.qa_review_mark(1,1,'correct','') as member_mark_should_fail;
select count(*) from private.qa_review_items as member_table_should_fail;
-- c1 before grant
select set_config('test.uid','00000000-0000-0000-0000-0000000000c1',false);
select public.is_qa_reviewer() as c1_before;
select * from public.owner_list_qa_reviewers() as c1_owner_fn_should_fail;
select public.owner_set_qa_reviewer('00000000-0000-0000-0000-0000000000c1', true) as c1_self_grant_should_fail;
-- owner grants c1; tries granting member (should fail)
select set_config('test.uid','00000000-0000-0000-0000-00000000000a',false);
select public.is_qa_reviewer() as owner_is_reviewer;
select public.owner_set_qa_reviewer('00000000-0000-0000-0000-0000000000ee', true) as grant_member_should_fail;
select public.owner_set_qa_reviewer('00000000-0000-0000-0000-0000000000c1', true) as grant_c1;
select username, admin_role, can_review from public.owner_list_qa_reviewers();
-- c1 reviews
select set_config('test.uid','00000000-0000-0000-0000-0000000000c1',false);
select public.is_qa_reviewer() as c1_after;
select question_id, item_no, question, answer, sources, verdict from public.qa_review_round_items(1);
select public.qa_review_mark(1,1,'correct','ok') is not null as marked;
select public.qa_review_mark(1,2,'maybe','') as bad_verdict_should_fail;
select public.qa_review_mark(1,2,'wrong','x') is not null as marked2;
select total, reviewed, correct from public.qa_review_list_rounds();
select question_id, verdict, reviewed_by_name from public.qa_review_round_items(1);
select public.qa_review_mark(1,2,null,'') is not null as cleared;
select total, reviewed, correct from public.qa_review_list_rounds();
-- c2 never granted
select set_config('test.uid','00000000-0000-0000-0000-0000000000c2',false);
select public.is_qa_reviewer() as c2;
-- revoke c1, and revoked admin loses access
select set_config('test.uid','00000000-0000-0000-0000-00000000000a',false);
select public.owner_set_qa_reviewer('00000000-0000-0000-0000-0000000000c1', false) as revoke_c1;
select set_config('test.uid','00000000-0000-0000-0000-0000000000c1',false);
select public.is_qa_reviewer() as c1_after_revoke;
reset role;
