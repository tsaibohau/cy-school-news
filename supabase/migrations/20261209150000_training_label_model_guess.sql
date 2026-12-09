-- 標記頁「Qwen 確認」模式：Qwen 先猜分類（tools/qwen_annotate.py，在 Actions 本地推論），
-- 主要管理員只按「對／不對」，不對再點正確的分類。
-- 這裡多記兩欄：當時 Qwen 猜了什麼、哪一版模型與提示詞，之後才算得出 Qwen 的正確率、
-- 也能分辨哪些標記是看過 Qwen 答案才標的。
-- 盲測集必須是人自己判斷的：label_set = 'blind' 的列不能有 Qwen 的猜測。
-- 權限不變：資料表仍只給 service_role，三個函式仍是 owner 專用。

alter table private.announcement_training_label
  add column if not exists model_label text,
  add column if not exists model_version text;

alter table private.announcement_training_label
  drop constraint if exists training_label_model_value,
  drop constraint if exists training_label_model_version,
  drop constraint if exists training_label_blind_without_model;
alter table private.announcement_training_label
  add constraint training_label_model_value check (model_label is null or model_label in (
    '段考考試','升學','招生編班','選課','競賽','榮譽榜','獎助學金','研習活動','社團','生活學務','教職員','行政公告','一般')),
  add constraint training_label_model_version check (
    model_version is null or model_version ~ '^[A-Za-z0-9._:-]{1,60}$'),
  add constraint training_label_blind_without_model check (
    label_set <> 'blind' or (model_label is null and model_version is null));

-- 參數個數變了：先刪舊的八參數版本，避免 PostgREST 遇到兩個同名函式不知道該叫哪一個。
drop function if exists public.owner_save_announcement_label(text, text, text, text, text, text, date, text);

create or replace function public.owner_save_announcement_label(
  p_announcement_id text,
  p_label text,
  p_label_set text,
  p_school text,
  p_title text,
  p_office text default '',
  p_published_on date default null,
  p_rule_category text default null,
  p_model_label text default null,
  p_model_version text default null
)
returns timestamptz
language plpgsql
volatile
security definer
set search_path to 'pg_catalog', 'public', 'private'
as $function$
declare
  caller uuid := auth.uid();
  saved_at timestamptz;
begin
  if caller is null or not public.is_app_owner() then
    raise exception 'owner_only' using errcode = '42501';
  end if;
  insert into private.announcement_training_label as t
    (announcement_id, labeler, label, label_set, school, title, office, published_on, rule_category,
     model_label, model_version)
  values
    (p_announcement_id, caller, p_label, coalesce(p_label_set, 'train'), p_school, btrim(coalesce(p_title, '')),
     btrim(coalesce(p_office, '')), p_published_on, p_rule_category,
     p_model_label, case when p_model_label is null then null else p_model_version end)
  on conflict (announcement_id, labeler) do update set
    label = excluded.label,
    label_set = excluded.label_set,
    school = excluded.school,
    title = excluded.title,
    office = excluded.office,
    published_on = excluded.published_on,
    rule_category = excluded.rule_category,
    -- 一般模式改答案時不帶 Qwen 的猜測：保留原本記下的；改成盲測集則一律清掉（由檢查條件把關）。
    model_label = case when excluded.label_set = 'blind' then null
                       when excluded.model_label is not null then excluded.model_label
                       else t.model_label end,
    model_version = case when excluded.label_set = 'blind' then null
                         when excluded.model_label is not null then excluded.model_version
                         else t.model_version end,
    updated_at = now()
  returning t.updated_at into saved_at;
  return saved_at;
end
$function$;

-- 回傳欄位多了兩個：回傳型別改變只能刪掉重建。
drop function if exists public.owner_list_announcement_labels(integer, integer);

create function public.owner_list_announcement_labels(page_size integer default 1000, page_offset integer default 0)
returns table(announcement_id text, labeler uuid, label text, label_set text, school text, title text, office text,
              published_on date, rule_category text, updated_at timestamptz, model_label text, model_version text)
language plpgsql
stable
security definer
set search_path to 'pg_catalog', 'public', 'private'
as $function$
begin
  if auth.uid() is null or not public.is_app_owner() then
    raise exception 'owner_only' using errcode = '42501';
  end if;
  if page_size not between 1 and 1000 or page_offset not between 0 and 1000000 then
    raise exception 'invalid_label_page' using errcode = '22023';
  end if;
  return query
    select t.announcement_id, t.labeler, t.label, t.label_set, t.school, t.title, t.office,
           t.published_on, t.rule_category, t.updated_at, t.model_label, t.model_version
    from private.announcement_training_label t
    order by t.updated_at, t.announcement_id, t.labeler
    limit page_size offset page_offset;
end
$function$;

revoke all on function public.owner_save_announcement_label(text, text, text, text, text, text, date, text, text, text) from public, anon;
revoke all on function public.owner_list_announcement_labels(integer, integer) from public, anon;
grant execute on function public.owner_save_announcement_label(text, text, text, text, text, text, date, text, text, text) to authenticated;
grant execute on function public.owner_list_announcement_labels(integer, integer) to authenticated;
