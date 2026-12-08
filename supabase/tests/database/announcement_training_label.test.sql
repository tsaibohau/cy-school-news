begin;
create extension if not exists pgtap with schema extensions;
select plan(14);

insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at) values
 ('00000000-0000-4000-8000-00000000da01','authenticated','authenticated','label-owner-a@local.test','',now()),
 ('00000000-0000-4000-8000-00000000db02','authenticated','authenticated','label-owner-b@local.test','',now()),
 ('00000000-0000-4000-8000-00000000dc03','authenticated','authenticated','label-coadmin@local.test','',now())
on conflict(id) do nothing;
insert into public.account_access(user_id,status,service_level) values
 ('00000000-0000-4000-8000-00000000da01','approved','full'),
 ('00000000-0000-4000-8000-00000000db02','approved','full'),
 ('00000000-0000-4000-8000-00000000dc03','approved','full')
on conflict(user_id) do update set status='approved',service_level='full';
insert into public.app_admins(user_id,admin_role,created_by,revoked_at) values
 ('00000000-0000-4000-8000-00000000da01','owner','00000000-0000-4000-8000-00000000da01',null),
 ('00000000-0000-4000-8000-00000000db02','owner','00000000-0000-4000-8000-00000000da01',null),
 ('00000000-0000-4000-8000-00000000dc03','co_admin','00000000-0000-4000-8000-00000000da01',null)
on conflict(user_id) do update set admin_role=excluded.admin_role,revoked_at=null;

set local role anon;
select throws_ok($$select * from public.owner_list_announcement_labels()$$,'42501',null,'anon cannot list labels');

set local role authenticated;
set local "request.jwt.claim.sub"='00000000-0000-4000-8000-00000000dc03';
select throws_ok($$select public.owner_save_announcement_label('cysh-9001','競賽','train','cysh','測試標題')$$,'42501','owner_only','co-admin cannot label');
select throws_ok($$select * from public.owner_list_announcement_labels()$$,'42501','owner_only','co-admin cannot read labels');
select throws_ok($$select count(*) from private.announcement_training_label$$,'42501',null,'authenticated has no direct table access');

set local "request.jwt.claim.sub"='00000000-0000-4000-8000-00000000da01';
select lives_ok($$select public.owner_save_announcement_label('cysh-9001','競賽','train','cysh','測試標題','教務處','2026-11-01','研習活動')$$,'owner saves a label');
select lives_ok($$select public.owner_save_announcement_label('cysh-9001','榮譽榜','train','cysh','測試標題')$$,'owner changes the answer');
select is((select count(*)::int from public.owner_list_announcement_labels()),1,'changing the answer keeps one row');
select is((select label from public.owner_list_announcement_labels()),'榮譽榜','the newest answer wins');
select throws_ok($$select public.owner_save_announcement_label('cysh-9002','不存在的分類','train','cysh','測試標題')$$,'23514',null,'unknown labels are rejected');
select throws_ok($$select public.owner_save_announcement_label('cysh-9003','競賽','train','pksh','測試標題')$$,'23514',null,'school must match the announcement id');

set local "request.jwt.claim.sub"='00000000-0000-4000-8000-00000000db02';
select lives_ok($$select public.owner_save_announcement_label('cysh-9001','競賽','blind','cysh','測試標題')$$,'a second owner labels the same announcement');
select is((select count(*)::int from public.owner_list_announcement_labels()),2,'both owners see both answers for agreement');

set local "request.jwt.claim.sub"='00000000-0000-4000-8000-00000000da01';
select ok((select public.owner_delete_announcement_label('cysh-9001')),'owner deletes their own label');
select is((select count(*)::int from public.owner_list_announcement_labels()),1,'only the other owner label remains');

select * from finish();
rollback;
