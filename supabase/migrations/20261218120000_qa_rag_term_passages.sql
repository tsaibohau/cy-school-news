-- 問校務「AI 試寫版」（管理員試用）：依正式用語比對嘉中公開內文，回傳含該詞的原文段落。
-- 給 qa-rag 邊緣函式用（帶著管理員自己的登入呼叫）。只讀嘉中（cysh-）、未下架、非進修部的文件；
-- 每個詞最多 2 份文件（學生手冊與處室網頁優先），總共最多 6 份，每份最多 2 段、每段最多 240 字。
-- 不寫入任何資料、不記錄查詢內容。
create or replace function public.qa_rag_term_passages(p_terms text[])
returns table(announcement_id text, title text, passage text)
language plpgsql
stable
security definer
set search_path to 'pg_catalog', 'private', 'public'
as $function$
#variable_conflict use_column
declare
  terms text[];
begin
  if auth.uid() is null or not public.is_app_admin() then
    raise exception 'admin_only' using errcode = '42501';
  end if;
  select array_agg(distinct w) into terms
  from (select btrim(x) as w from unnest(coalesce(p_terms, '{}'::text[])) as x limit 8) s
  where char_length(w) between 2 and 20;
  if terms is null then return; end if;

  return query
  with docs as (
    select c.announcement_id as id, coalesce(c.detail->>'title', '') as title, c.detail as d,
           (c.announcement_id like 'cysh-handbook-%' or c.announcement_id like 'cysh-info-%') as rule
    from private.announcement_member_content c
    where c.announcement_id like 'cysh-%'
      and coalesce(c.detail->>'title', '') not like '%進修部%'
      and not exists (select 1 from private.announcement_lifecycle l where l.announcement_id = c.announcement_id and l.action = 'archive')
  ),
  units as (
    select docs.id, docs.title, docs.rule, x.ord, x.u
    from docs,
    lateral (
      select b.ord * 1000 as ord, b.v->>'text' as u
        from jsonb_array_elements(case when jsonb_typeof(docs.d->'blocks') = 'array' then docs.d->'blocks' else '[]'::jsonb end) with ordinality as b(v, ord)
        where jsonb_typeof(b.v->'text') = 'string'
      union all
      select b.ord * 1000 + i.ord, i.v #>> '{}'
        from jsonb_array_elements(case when jsonb_typeof(docs.d->'blocks') = 'array' then docs.d->'blocks' else '[]'::jsonb end) with ordinality as b(v, ord),
             jsonb_array_elements(case when jsonb_typeof(b.v->'items') = 'array' then b.v->'items' else '[]'::jsonb end) with ordinality as i(v, ord)
      union all
      select b.ord * 1000 + r.ord, (select string_agg(cell #>> '{}', ' ') from jsonb_array_elements(r.v) as cell)
        from jsonb_array_elements(case when jsonb_typeof(docs.d->'blocks') = 'array' then docs.d->'blocks' else '[]'::jsonb end) with ordinality as b(v, ord),
             jsonb_array_elements(case when jsonb_typeof(b.v->'rows') = 'array' then b.v->'rows' else '[]'::jsonb end) with ordinality as r(v, ord)
        where jsonb_typeof(r.v) = 'array'
      union all
      select 900000000 + a.ord * 10000 + ln.ord, ln.line
        from jsonb_array_elements(case when jsonb_typeof(docs.d->'attachments') = 'array' then docs.d->'attachments' else '[]'::jsonb end) with ordinality as a(v, ord),
             regexp_split_to_table(coalesce(a.v->>'embedded_text', ''), E'\n+') with ordinality as ln(line, ord)
    ) as x
    where x.u is not null and char_length(btrim(x.u)) > 1
  ),
  hits as (
    select t.term, u.id, u.title, u.rule, u.ord, u.u
    from units u cross join unnest(terms) as t(term)
    where position(t.term in u.u) > 0
  ),
  per_term as (
    select h.term, h.id, h.rule, count(*) as n,
           row_number() over (partition by h.term order by h.rule desc, count(*) desc, h.id desc) as rk
    from hits h group by h.term, h.id, h.rule
  ),
  chosen as (
    select p.id, min(p.rk) as best, bool_or(p.rule) as rule
    from per_term p where p.rk <= 2 group by p.id
    order by bool_or(p.rule) desc, min(p.rk), p.id desc
    limit 6
  ),
  picked as (
    select h.id, h.title, h.ord, h.u,
           row_number() over (partition by h.id order by h.ord) as k
    from (select distinct id, title, ord, u from hits) h
    where h.id in (select id from chosen)
  )
  select pk.id, pk.title, left(btrim(pk.u), 240)
  from picked pk join chosen ch on ch.id = pk.id
  where pk.k <= 2
  order by ch.rule desc, ch.best, pk.id, pk.ord;
end
$function$;

revoke all on function public.qa_rag_term_passages(text[]) from public, anon;
grant execute on function public.qa_rag_term_passages(text[]) to authenticated;
