begin;
create extension if not exists pgtap with schema extensions;
select plan(14);

insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at) values
 ('00000000-0000-4000-8000-00000000a1a1','authenticated','authenticated','qint-owner@local.test','',now()),
 ('00000000-0000-4000-8000-00000000b2b2','authenticated','authenticated','qint-member@local.test','',now())
on conflict(id) do nothing;
insert into public.account_access(user_id,status,service_level) values
 ('00000000-0000-4000-8000-00000000a1a1','approved','full'),
 ('00000000-0000-4000-8000-00000000b2b2','approved','full')
on conflict(user_id) do update set status='approved',service_level='full';
insert into public.app_admins(user_id,admin_role,created_by,revoked_at) values
 ('00000000-0000-4000-8000-00000000a1a1','owner','00000000-0000-4000-8000-00000000a1a1',null)
on conflict(user_id) do update set admin_role=excluded.admin_role,revoked_at=null;

-- 一般會員：不能列、不能按
set local role authenticated;
set local "request.jwt.claim.sub"='00000000-0000-4000-8000-00000000b2b2';
select throws_ok($$select * from public.qa_intent_list_reviews('cysh')$$,'42501','reviewer_only','members cannot list reviews');
select throws_ok($$select public.qa_intent_mark('cysh','fac_repair','confirmed','{}'::jsonb,'','0123456789abcdef','d1')$$,'42501','reviewer_only','members cannot mark cards');
select throws_ok($$select count(*) from private.qa_intent_reviews$$,'42501',null,'members cannot read the table');

-- 主要管理員（審核員）
set local "request.jwt.claim.sub"='00000000-0000-4000-8000-00000000a1a1';
select throws_ok($$select public.qa_intent_mark('cysh','fac_repair','maybe','{}'::jsonb,'','0123456789abcdef','d1')$$,'22023','invalid_status','unknown status is refused');
select throws_ok($$select public.qa_intent_mark('cysh','fac_repair','confirmed','{"fact_refs":[]}'::jsonb,'','0123456789abcdef','d1')$$,'22023','invalid_edits','non-editable fields are refused');
select ok(public.qa_intent_mark('cysh','fac_repair','held','{}'::jsonb,'先等等','0123456789abcdef','d1') is not null,'reviewer holds a card');
select ok(public.qa_intent_mark('cysh','fac_repair','confirmed','{"answer":"改過"}'::jsonb,'','0123456789abcdef','d1') is not null,'reviewer confirms with an edit');
select is((select status from public.qa_intent_list_reviews('cysh') where card_id='fac_repair'),'confirmed','list shows the latest state');
reset role;
select is((select previous->>'status' from private.qa_intent_review_log where card_id='fac_repair' order by id desc limit 1),'held','the previous version is backed up before overwrite');

set local role anon;
select is((select edits->>'answer' from public.qa_intent_confirmed('cysh') where card_id='fac_repair'),'改過','anon sees confirmed cards and their edits');
select throws_ok($$select * from public.qa_intent_list_reviews('cysh')$$,'42501',null,'anon cannot list reviews');

set local role authenticated;
set local "request.jwt.claim.sub"='00000000-0000-4000-8000-00000000a1a1';
select ok(public.qa_intent_mark('cysh','food_coop','held','{}'::jsonb,'','00000000aaaaaaaa','d1') is not null,'a held card');
select ok(public.qa_intent_mark('cysh','fac_repair',null) is not null,'reviewer withdraws');
set local role anon;
select is((select count(*)::int from public.qa_intent_confirmed('cysh')),0,'held and withdrawn cards never reach the gate');

select * from finish();
rollback;
