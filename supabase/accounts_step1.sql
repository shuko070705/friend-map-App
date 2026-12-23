-- schema.sql・step4.sql・friends.sql の適用後に、SQL Editor で全体を実行。
-- 既存のグループ、投稿、写真のパスはそのまま残す。
begin;

-- 新しい店はアカウントから登録する。最初の投稿を作る前も登録者だけは参照できる。
alter table public.spots alter column group_id drop not null;
drop policy if exists "personal_spots_insert" on public.spots;
create policy "personal_spots_insert" on public.spots for insert to authenticated
  with check (group_id is null and created_by = auth.uid());
drop policy if exists "personal_spots_select" on public.spots;
create policy "personal_spots_select" on public.spots for select to authenticated
  using (group_id is null and created_by = auth.uid());

-- 既存の spots_select は can_see_spot を通して、見える投稿がある店を返す。
-- 投稿の閲覧範囲（posts_select）は変更しない。
drop policy if exists "posts_insert" on public.posts;
create policy "posts_insert" on public.posts for insert to authenticated
  with check (
    author_id = auth.uid()
    and exists (select 1 from public.spots s where s.id = spot_id)
  );

-- 自分の投稿内容だけを編集できる。投稿者、店、投稿日時は変更不可。
revoke update on public.posts from public, anon, authenticated;
grant update (comment, tags, photo_path) on public.posts to authenticated;
grant delete on public.posts to authenticated; -- schema.sql の posts_delete_own が適用される
drop policy if exists "posts_update_own" on public.posts;
create policy "posts_update_own" on public.posts for update to authenticated
  using (author_id = auth.uid()) with check (author_id = auth.uid());
drop policy if exists "companions_delete_own" on public.post_companions;
create policy "companions_delete_own" on public.post_companions for delete to authenticated
  using (exists (select 1 from public.posts p where p.id = post_id and p.author_id = auth.uid()));

-- 旧グループフォルダも含めて非公開にし、新規アップロードは本人のフォルダだけにする。
update storage.buckets set public = false where id = 'photos';
drop policy if exists "photos_insert" on storage.objects;
create policy "photos_insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'photos' and (storage.foldername(name))[1] = auth.uid()::text);

-- 本人または、その写真の所有者が書いた投稿を閲覧できる人だけが取得可能。
-- 参照先の posts にも RLS が適用される。パスだけを別の投稿に転記しても公開されない。
drop policy if exists "photos_select" on storage.objects;
create policy "photos_select" on storage.objects for select to authenticated
  using (
    bucket_id = 'photos' and (
      owner_id = auth.uid()::text
      or exists (
        select 1 from public.posts p
        where p.photo_path = storage.objects.name and p.author_id::text = storage.objects.owner_id
      )
    )
  );
drop policy if exists "photos_delete_unused" on storage.objects;
create policy "photos_delete_unused" on storage.objects for delete to authenticated
  using (
    bucket_id = 'photos' and owner_id = auth.uid()::text
    and not exists (select 1 from public.posts p where p.photo_path = storage.objects.name)
  );
create index if not exists posts_photo_path_idx on public.posts(photo_path) where photo_path is not null;

-- 店、投稿、同行者はまとめて保存し、途中で失敗した場合はすべて取り消す。
-- 呼び出し元の権限で実行するため、通常の RLS が各操作に適用される。
create or replace function public.save_post(
  p_post_id uuid, p_spot_id uuid, p_new_spot jsonb, p_comment text,
  p_tags text[], p_photo_path text, p_companions uuid[]
) returns uuid language plpgsql security invoker set search_path = '' as $$
declare
  sid uuid := p_spot_id;
  pid uuid := p_post_id;
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;

  if pid is null then
    if sid is null then
      insert into public.spots (name, lat, lng, genre, scenes, budget_max)
      values (
        p_new_spot->>'name', (p_new_spot->>'lat')::float8, (p_new_spot->>'lng')::float8,
        p_new_spot->>'genre', array[p_new_spot->>'scene'], (p_new_spot->>'budget')::int
      ) returning id into sid;
    end if;
    insert into public.posts (spot_id, comment, tags, photo_path)
      values (sid, p_comment, p_tags, p_photo_path) returning id into pid;
  else
    update public.posts set comment = p_comment, tags = p_tags, photo_path = p_photo_path
      where id = pid and spot_id = sid and author_id = auth.uid();
    if not found then raise exception 'post not found'; end if;
    delete from public.post_companions
      where post_id = pid and not (user_id = any(p_companions));
  end if;

  insert into public.post_companions (post_id, user_id)
    select distinct pid, c.uid from unnest(p_companions) as c(uid)
    where not exists (
      select 1 from public.post_companions pc where pc.post_id = pid and pc.user_id = c.uid
    );
  return sid;
end;
$$;
revoke execute on function public.save_post(uuid,uuid,jsonb,text,text[],text,uuid[]) from public, anon;
grant execute on function public.save_post(uuid,uuid,jsonb,text,text[],text,uuid[]) to authenticated;

commit;
