begin;
create extension if not exists pgtap with schema extensions;
select plan(9);

insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at) values
 ('00000000-0000-4000-8000-00000000ca01','authenticated','authenticated','qcal-owner@local.test','',now()),
 ('00000000-0000-4000-8000-00000000cb02','authenticated','authenticated','qcal-member@local.test','',now())
on conflict(id) do nothing;
insert into public.account_access(user_id,status,service_level) values
 ('00000000-0000-4000-8000-00000000ca01','approved','full'),
 ('00000000-0000-4000-8000-00000000cb02','approved','full')
on conflict(user_id) do update set status='approved',service_level='full';
insert into public.app_admins(user_id,admin_role,created_by,revoked_at) values
 ('00000000-0000-4000-8000-00000000ca01','owner','00000000-0000-4000-8000-00000000ca01',null)
on conflict(user_id) do update set admin_role=excluded.admin_role,revoked_at=null;

-- 兩題改寫過的測試題：一題 dev、一題 holdout。
insert into private.qa_question_bank(question,question_key,created_by) values
 ('校準測試題甲','校準測試題甲','00000000-0000-4000-8000-00000000ca01'),
 ('校準測試題乙','校準測試題乙','00000000-0000-4000-8000-00000000ca01');
insert into private.qa_eval_split(question_id,part,seed)
 select id, case when question='校準測試題甲' then 'dev' else 'holdout' end, 1 from private.qa_question_bank where question like '校準測試題%';

select throws_ok($$select private.create_qa_calibration_round(1,'t','x',
  jsonb_build_array(jsonb_build_object('question_id',(select id from private.qa_question_bank where question='校準測試題乙'),'item_no',1,'answer','回答')))$$,
  '22023','calibration_items_must_be_dev','calibration rounds refuse holdout questions');
select throws_ok($$select private.create_qa_review_round(1,'t','x',
  jsonb_build_array(jsonb_build_object('question_id',(select id from private.qa_question_bank where question='校準測試題甲'),'item_no',1,'answer','回答')))$$,
  '22023','round_items_must_be_holdout','gate rounds still refuse dev questions');
select ok(private.create_qa_calibration_round(2,'t','x',
  jsonb_build_array(jsonb_build_object('question_id',(select id from private.qa_question_bank where question='校準測試題甲'),'item_no',1,'answer','回答'))) is not null,
  'a calibration round is created from dev');
select is((select kind from private.qa_review_rounds where seed=2),'calibration','the round is marked calibration');
select throws_ok($$update private.qa_review_rounds set kind='其他' where seed=2$$,'23514',null,'unknown kinds are rejected');

set local role authenticated;
set local "request.jwt.claim.sub"='00000000-0000-4000-8000-00000000cb02';
select throws_ok($$select * from public.qa_review_list_rounds()$$,'42501','reviewer_only','non-reviewers cannot list rounds');
select throws_ok($$select private.create_qa_calibration_round(3,'t','x','[]'::jsonb)$$,'42501',null,'authenticated cannot create calibration rounds');

set local "request.jwt.claim.sub"='00000000-0000-4000-8000-00000000ca01';
select is((select kind from public.qa_review_list_rounds() where seed=2),'calibration','reviewers see the round kind');

set local role anon;
select throws_ok($$select * from public.qa_review_list_rounds()$$,'42501',null,'anon cannot list rounds');

select * from finish();
rollback;
