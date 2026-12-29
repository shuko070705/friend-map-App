-- phase3_photo_quota.sql の後に一度だけ適用。投稿の既存RLS・共有先・写真の権限を引き継ぐ。
begin;
set local lock_timeout = '5s';
set local search_path = '';

do $$
begin
  if to_regclass('tomo_private.photo_usage') is null
     or to_regprocedure('tomo_private.save_post(uuid,uuid,jsonb,text,text[],text,uuid[],boolean,uuid[])') is null
     or not exists (select from pg_policies where schemaname='public' and tablename='posts'
                    and policyname='phase2_limit' and permissive='RESTRICTIVE')
  then raise exception 'Phase 3 required'; end if;
end $$;

-- 空配列は未分類。既存のひとことタグ6件はそのまま残す。
alter table public.posts
  add column cuisines text[] not null default '{}',
  add column food_tags text[] not null default '{}';

-- 保存・共有・写真の検証は従来の関数に任せ、同じトランザクションで本人の行だけを更新。
-- 旧クライアントの save_post からは分類を書き換えない。
create function tomo_private.save_post_food(
  p_post_id uuid, p_spot_id uuid, p_new_spot jsonb, p_comment text, p_tags text[],
  p_photo_path text, p_companions uuid[], p_share_friends boolean, p_group_ids uuid[],
  p_cuisines text[], p_food_tags text[]
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  saved jsonb;
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  if p_cuisines is null or cardinality(p_cuisines)>12 or array_ndims(p_cuisines)>1
     or cardinality(p_cuisines)<>(select count(distinct c) from unnest(p_cuisines) c)
     or not (p_cuisines <@ array['Japanese','Chinese','Korean','Mexican','American','Italian',
          'Thai','Indian','Vietnamese','Mediterranean','French','Other'])
     or p_food_tags is null or cardinality(p_food_tags)>5 or array_ndims(p_food_tags)>1
     or cardinality(p_food_tags)<>(select count(distinct t) from unnest(p_food_tags) t)
     or not (p_food_tags <@ array['Healthy','Vegetarian','Vegan','Gluten-Free','Halal'])
  then raise exception 'invalid content'; end if;

  saved := tomo_private.save_post(p_post_id,p_spot_id,p_new_spot,p_comment,p_tags,p_photo_path,
    p_companions,p_share_friends,p_group_ids);
  update public.posts set cuisines=p_cuisines, food_tags=p_food_tags
    where id=(saved->>'post_id')::uuid and author_id=auth.uid();
  if not found then raise exception 'invalid post'; end if;
  return saved;
end $$;

create function public.save_post_food(
  p_post_id uuid, p_spot_id uuid, p_new_spot jsonb, p_comment text, p_tags text[],
  p_photo_path text, p_companions uuid[], p_share_friends boolean, p_group_ids uuid[],
  p_cuisines text[], p_food_tags text[]
) returns jsonb language sql security invoker set search_path='' as $$
  select tomo_private.save_post_food(p_post_id,p_spot_id,p_new_spot,p_comment,p_tags,p_photo_path,
    p_companions,p_share_friends,p_group_ids,p_cuisines,p_food_tags)
$$;

revoke all on function tomo_private.save_post_food(uuid,uuid,jsonb,text,text[],text,uuid[],boolean,uuid[],text[],text[]),
  public.save_post_food(uuid,uuid,jsonb,text,text[],text,uuid[],boolean,uuid[],text[],text[])
  from public,anon,authenticated;
grant execute on function tomo_private.save_post_food(uuid,uuid,jsonb,text,text[],text,uuid[],boolean,uuid[],text[],text[]),
  public.save_post_food(uuid,uuid,jsonb,text,text[],text,uuid[],boolean,uuid[],text[],text[])
  to authenticated;
notify pgrst, 'reload schema';
commit;
