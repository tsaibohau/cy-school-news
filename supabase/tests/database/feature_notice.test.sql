begin;
create extension if not exists pgtap with schema extensions;
select plan(12);

insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at) values
 ('00000000-0000-4000-8000-00000000ea01','authenticated','authenticated','notice-owner@local.test','',now()),
 ('00000000-0000-4000-8000-00000000eb02','authenticated','authenticated','notice-coadmin@local.test','',now()),
 ('00000000-0000-4000-8000-00000000ec03','authenticated','authenticated','notice-member@local.test','',now())
on conflict(id) do nothing;
insert into public.account_access(user_id,status,service_level) values
 ('00000000-0000-4000-8000-00000000ea01','approved','full'),
 ('00000000-0000-4000-8000-00000000eb02','approved','full'),
 ('00000000-0000-4000-8000-00000000ec03','approved','full')
on conflict(user_id) do update set status='approved',service_level='full';
insert into public.app_admins(user_id,admin_role,created_by,revoked_at) values
 ('00000000-0000-4000-8000-00000000ea01','owner','00000000-0000-4000-8000-00000000ea01',null),
 ('00000000-0000-4000-8000-00000000eb02','co_admin','00000000-0000-4000-8000-00000000ea01',null)
on conflict(user_id) do update set admin_role=excluded.admin_role,revoked_at=null;

set local role anon;
select throws_ok($$select public.owner_set_feature_notice('assistant','測試')$$,'42501',null,'anon cannot write a notice');
select throws_ok($$select count(*) from public.feature_notices$$,'42501',null,'anon has no direct table access');

set local role authenticated;
set local "request.jwt.claim.sub"='00000000-0000-4000-8000-00000000eb02';
select throws_ok($$select public.owner_set_feature_notice('assistant','測試')$$,'42501','owner_required','co-admin cannot write a notice');
set local "request.jwt.claim.sub"='00000000-0000-4000-8000-00000000ec03';
select throws_ok($$select public.owner_set_feature_notice('assistant','測試')$$,'42501','owner_required','member cannot write a notice');

set local "request.jwt.claim.sub"='00000000-0000-4000-8000-00000000ea01';
select lives_ok($$select public.owner_set_feature_notice('assistant','  問校務維護中，
預計週五恢復。  ')$$,'owner writes a notice');
select throws_ok($$select public.owner_set_feature_notice('weather','測試')$$,'22023','invalid_capability','unknown feature is rejected');
select throws_ok($$select public.owner_set_feature_notice('assistant',repeat('字',201))$$,'22001','notice_too_long','notice longer than 200 characters is rejected');

set local role anon;
select is((select message from public.current_feature_notices() where capability='assistant'),'問校務維護中， 預計週五恢復。','anon reads the trimmed one-line notice');

set local role authenticated;
set local "request.jwt.claim.sub"='00000000-0000-4000-8000-00000000ec03';
select is((select count(*)::int from public.current_feature_notices()),1,'member reads the notice');

set local "request.jwt.claim.sub"='00000000-0000-4000-8000-00000000ea01';
select lives_ok($$select public.owner_set_feature_notice('assistant','   ')$$,'blank notice clears it');
select is((select count(*)::int from public.current_feature_notices()),0,'cleared notice is gone');
reset role;
select is((select count(*)::int from public.feature_notices),0,'no row left behind');

select * from finish();
rollback;
