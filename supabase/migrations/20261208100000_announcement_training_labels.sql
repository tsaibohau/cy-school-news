-- 公告分類訓練標記（docs/qa-language-model-training-plan.md 第 4 節）。
-- 主要管理員（owner）在正式站「管理員介面 → 公告分類標記」一次標一則；
-- 資料表放在 private schema，anon／authenticated 沒有直接權限，只能透過下面三個 owner 專用函式存取。
-- 其他學校的公告標題也會存在這裡，所以這張表跟私有 bucket 一樣，只給 owner 讀。

create table if not exists private.announcement_training_label (
  announcement_id text not null,
  labeler uuid not null references auth.users(id) on delete cascade,
  label text not null,
  label_set text not null default 'train',
  school text not null,
  title text not null,
  office text not null default '',
  published_on date,
  rule_category text,
  taxonomy_version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (announcement_id, labeler),
  constraint training_label_id_shape check (announcement_id ~ '^[a-z][a-z0-9]{1,15}-[A-Za-z0-9._-]{1,150}$'),
  constraint training_label_value check (label in (
    '段考考試','升學','招生編班','選課','競賽','榮譽榜','獎助學金','研習活動','社團','生活學務','教職員','行政公告','一般')),
  constraint training_label_rule_value check (rule_category is null or rule_category in (
    '段考考試','升學','招生編班','選課','競賽','榮譽榜','獎助學金','研習活動','社團','生活學務','教職員','行政公告','一般')),
  constraint training_label_set check (label_set in ('train', 'blind')),
  constraint training_label_school check (school ~ '^[a-z][a-z0-9]{1,15}$' and announcement_id like school || '-%'),
  constraint training_label_title check (char_length(title) between 1 and 300),
  constraint training_label_office check (char_length(office) <= 120),
  constraint training_label_taxonomy check (taxonomy_version = 1)
);

create index if not exists announcement_training_label_updated_idx
  on private.announcement_training_label (updated_at, announcement_id);

alter table private.announcement_training_label enable row level security;
revoke all on table private.announcement_training_label from public, anon, authenticated;
grant select, insert, update, delete on private.announcement_training_label to service_role;

-- 存一則（同一個人再標一次＝改答案）。回傳存檔時間。
create or replace function public.owner_save_announcement_label(
  p_announcement_id text,
  p_label text,
  p_label_set text,
  p_school text,
  p_title text,
  p_office text default '',
  p_published_on date default null,
  p_rule_category text default null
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
    (announcement_id, labeler, label, label_set, school, title, office, published_on, rule_category)
  values
    (p_announcement_id, caller, p_label, coalesce(p_label_set, 'train'), p_school, btrim(coalesce(p_title, '')),
     btrim(coalesce(p_office, '')), p_published_on, p_rule_category)
  on conflict (announcement_id, labeler) do update set
    label = excluded.label,
    label_set = excluded.label_set,
    school = excluded.school,
    title = excluded.title,
    office = excluded.office,
    published_on = excluded.published_on,
    rule_category = excluded.rule_category,
    updated_at = now()
  returning t.updated_at into saved_at;
  return saved_at;
end
$function$;

-- 刪掉自己對某則公告的標記（標錯想重來）。
create or replace function public.owner_delete_announcement_label(p_announcement_id text)
returns boolean
language plpgsql
volatile
security definer
set search_path to 'pg_catalog', 'public', 'private'
as $function$
declare
  caller uuid := auth.uid();
begin
  if caller is null or not public.is_app_owner() then
    raise exception 'owner_only' using errcode = '42501';
  end if;
  delete from private.announcement_training_label t
  where t.announcement_id = p_announcement_id and t.labeler = caller;
  return found;
end
$function$;

-- 列出所有 owner 的標記（一致率要比對不同人的答案；匯出檔與訓練程式也讀這裡）。
create or replace function public.owner_list_announcement_labels(page_size integer default 1000, page_offset integer default 0)
returns table(announcement_id text, labeler uuid, label text, label_set text, school text, title text, office text,
              published_on date, rule_category text, updated_at timestamptz)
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
           t.published_on, t.rule_category, t.updated_at
    from private.announcement_training_label t
    order by t.updated_at, t.announcement_id, t.labeler
    limit page_size offset page_offset;
end
$function$;

revoke all on function public.owner_save_announcement_label(text, text, text, text, text, text, date, text) from public, anon;
revoke all on function public.owner_delete_announcement_label(text) from public, anon;
revoke all on function public.owner_list_announcement_labels(integer, integer) from public, anon;
grant execute on function public.owner_save_announcement_label(text, text, text, text, text, text, date, text) to authenticated;
grant execute on function public.owner_delete_announcement_label(text) to authenticated;
grant execute on function public.owner_list_announcement_labels(integer, integer) to authenticated;
