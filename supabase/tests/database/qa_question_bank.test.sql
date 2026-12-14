begin;
create extension if not exists pgtap with schema extensions;
select plan(20);

insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at) values
 ('00000000-0000-4000-8000-00000000ea01','authenticated','authenticated','qbank-owner-a@local.test','',now()),
 ('00000000-0000-4000-8000-00000000eb02','authenticated','authenticated','qbank-owner-b@local.test','',now()),
 ('00000000-0000-4000-8000-00000000ec03','authenticated','authenticated','qbank-coadmin@local.test','',now())
on conflict(id) do nothing;
insert into public.account_access(user_id,status,service_level) values
 ('00000000-0000-4000-8000-00000000ea01','approved','full'),
 ('00000000-0000-4000-8000-00000000eb02','approved','full'),
 ('00000000-0000-4000-8000-00000000ec03','approved','full')
on conflict(user_id) do update set status='approved',service_level='full';
insert into public.app_admins(user_id,admin_role,created_by,revoked_at) values
 ('00000000-0000-4000-8000-00000000ea01','owner','00000000-0000-4000-8000-00000000ea01',null),
 ('00000000-0000-4000-8000-00000000eb02','owner','00000000-0000-4000-8000-00000000ea01',null),
 ('00000000-0000-4000-8000-00000000ec03','co_admin','00000000-0000-4000-8000-00000000ea01',null)
on conflict(user_id) do update set admin_role=excluded.admin_role,revoked_at=null;

set local role anon;
select throws_ok($$select * from public.owner_list_qa_questions()$$,'42501',null,'anon cannot list questions');
select throws_ok($$select * from public.owner_add_qa_questions(array['翹課被抓到會怎樣'])$$,'42501',null,'anon cannot add questions');

set local role authenticated;
set local "request.jwt.claim.sub"='00000000-0000-4000-8000-00000000ec03';
select throws_ok($$select * from public.owner_add_qa_questions(array['翹課被抓到會怎樣'])$$,'42501','owner_only','co-admin cannot add questions');
select throws_ok($$select * from public.owner_list_qa_questions()$$,'42501','owner_only','co-admin cannot read questions');
select throws_ok($$select count(*) from private.qa_question_bank$$,'42501',null,'authenticated has no direct table access');

set local "request.jwt.claim.sub"='00000000-0000-4000-8000-00000000ea01';
select results_eq($$select added, duplicates from public.owner_add_qa_questions(array['翹課被抓到會怎樣','段考是哪幾天？','段考 是哪幾天'],'校規手冊','第一批')$$,
  $$values (2, 1)$$,'owner adds a batch; the same question written differently counts once');
select results_eq($$select added, duplicates from public.owner_add_qa_questions(array['段考是哪幾天'])$$,
  $$values (0, 1)$$,'a question already in the bank is skipped');
select is((select count(*)::int from public.owner_list_qa_questions()),2,'two questions stored');
select throws_ok($$select * from public.owner_add_qa_questions(array['打 0912345678 問誰'])$$,'22023','personal_data','phone numbers are refused');
select throws_ok($$select * from public.owner_add_qa_questions(array['學號 1120345 的成績'])$$,'22023','personal_data','student numbers are refused');
select throws_ok($$select * from public.owner_add_qa_questions(array['翹課'],'不存在的分類')$$,'23514',null,'unknown categories are rejected');
select throws_ok($$select * from public.owner_add_qa_questions(array[]::text[])$$,'22023','invalid_question_count','an empty batch is rejected');

set local "request.jwt.claim.sub"='00000000-0000-4000-8000-00000000eb02';
select is((select count(*)::int from public.owner_list_qa_questions()),2,'a second owner sees the same bank');
select lives_ok($$select public.owner_update_qa_question((select id from public.owner_list_qa_questions() where question like '翹課%'),'翹課被抓會怎樣','校規手冊','改寫')$$,
  'an owner edits a question');
select ok((select public.owner_delete_qa_question((select id from public.owner_list_qa_questions() where question like '段考%'))),'an owner deletes a question');
select is((select question from public.owner_list_qa_questions()),'翹課被抓會怎樣','only the edited question remains');

-- 標記表：anon／authenticated 都碰不到；類型與抽檢狀態只收固定值。
select throws_ok($$select count(*) from private.qa_question_label$$,'42501',null,'authenticated has no access to labels');
set local role anon;
select throws_ok($$select count(*) from private.qa_question_label$$,'42501',null,'anon has no access to labels');
reset role;
select throws_ok($$insert into private.qa_question_label(question_id,response_type,confidence,answer) values ((select id from private.qa_question_bank limit 1),'亂寫','高','x')$$,
  '23514',null,'unknown response types are rejected');
select throws_ok($$insert into private.qa_question_label(question_id,response_type,confidence,answer,review_status) values ((select id from private.qa_question_bank limit 1),'有答案','高','x','抽檢通過')$$,
  '23514',null,'a passed review needs its time');

select * from finish();
rollback;
