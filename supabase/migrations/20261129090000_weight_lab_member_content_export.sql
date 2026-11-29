-- 權重實驗室：讓手動觸發的 GitHub Actions（weight-lab.yml）讀嘉中的會員內文，
-- 在 CI 機器上評估搜尋與問校務的權重，只輸出分數與權重，內文不離開受保護的環境。
--
-- * 只回傳公開學校（嘉中，cysh）的內容，與 can_view_school_content() 一致；其他學校不在這裡。
-- * 唯讀：只 select，不寫入。
-- * 只給 service_role：瀏覽器的 anon / authenticated 都不能呼叫，只能經由
--   weight-lab-content Edge Function，並且要帶獨立的 WEIGHT_LAB_TOKEN（與內文同步權杖分開，可單獨撤銷）。
-- * 依 announcement_id 分頁，每頁最多 200 筆。

create or replace function public.weight_lab_member_content(page_size integer default 200, after_id text default '')
returns table (
  announcement_id text,
  summary text,
  snippet text,
  detail jsonb,
  source_hash text
)
language sql
stable
security definer
set search_path to 'pg_catalog', 'public', 'private'
as $$
  select content.announcement_id, content.summary, content.snippet, content.detail, content.source_hash
  from private.announcement_member_content content
  where content.announcement_id like 'cysh-%'
    and content.announcement_id > coalesce(after_id, '')
  order by content.announcement_id
  limit least(greatest(coalesce(page_size, 200), 1), 200)
$$;

revoke all on function public.weight_lab_member_content(integer, text) from public, anon, authenticated;
grant execute on function public.weight_lab_member_content(integer, text) to service_role;
