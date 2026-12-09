begin;
create extension if not exists pgtap with schema extensions;
select plan(12);

insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at) values
 ('00000000-0000-4000-8000-00000000de01','authenticated','authenticated','model-owner@local.test','',now()),
 ('00000000-0000-4000-8000-00000000df02','authenticated','authenticated','model-coadmin@local.test','',now())
on conflict(id) do nothing;
insert into public.account_access(user_id,status,service_level) values
 ('00000000-0000-4000-8000-00000000de01','approved','full'),
 ('00000000-0000-4000-8000-00000000df02','approved','full')
on conflict(user_id) do update set status='approved',service_level='full';
insert into public.app_admins(user_id,admin_role,created_by,revoked_at) values
 ('00000000-0000-4000-8000-00000000de01','owner','00000000-0000-4000-8000-00000000de01',null),
 ('00000000-0000-4000-8000-00000000df02','co_admin','00000000-0000-4000-8000-00000000de01',null)
on conflict(user_id) do update set admin_role=excluded.admin_role,revoked_at=null;

select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid=p.pronamespace
           where n.nspname='public' and p.proname='owner_save_announcement_label'),1,
          'only one save function (no ambiguous overload for PostgREST)');
select ok(not has_function_privilege('anon','public.owner_save_announcement_label(text,text,text,text,text,text,date,text,text,text)','execute'),
          'anon cannot call the save function');

set local role authenticated;
set local "request.jwt.claim.sub"='00000000-0000-4000-8000-00000000df02';
select throws_ok($$select public.owner_save_announcement_label('cysh-9101','競賽','train','cysh','測試標題','',null,null,'競賽','qwen3-4b-q4km:abc')$$,
                 '42501','owner_only','co-admin still cannot label');

set local "request.jwt.claim.sub"='00000000-0000-4000-8000-00000000de01';
select lives_ok($$select public.owner_save_announcement_label('cysh-9101','競賽','train','cysh','測試標題')$$,
                'old eight-argument calls still work');
select lives_ok($$select public.owner_save_announcement_label('cysh-9102','榮譽榜','train','cysh','測試標題','學務處','2026-12-01','一般','競賽','qwen3-4b-q4km:91423427a209')$$,
                'owner saves a label together with the Qwen guess');
select is((select model_label || '|' || model_version from public.owner_list_announcement_labels() where announcement_id='cysh-9102'),
          '競賽|qwen3-4b-q4km:91423427a209','the list returns what Qwen guessed');
select lives_ok($$select public.owner_save_announcement_label('cysh-9102','社團','train','cysh','測試標題')$$,
                'changing the answer without a guess');
select is((select label || '|' || model_label from public.owner_list_announcement_labels() where announcement_id='cysh-9102'),
          '社團|競賽','keeps the earlier Qwen guess');
select throws_ok($$select public.owner_save_announcement_label('cysh-9103','競賽','blind','cysh','測試標題','',null,null,'競賽','qwen3-4b-q4km:abc')$$,
                 '23514',null,'blind labels cannot carry a model guess');
select lives_ok($$select public.owner_save_announcement_label('cysh-9102','社團','blind','cysh','測試標題')$$,
                'moving a label to the blind set');
select is((select coalesce(model_label,'none') from public.owner_list_announcement_labels() where announcement_id='cysh-9102'),
          'none','moving to the blind set clears the guess');
select throws_ok($$select public.owner_save_announcement_label('cysh-9104','競賽','train','cysh','測試標題','',null,null,'天氣','v1')$$,
                 '23514',null,'unknown model labels are rejected');

select * from finish();
rollback;
