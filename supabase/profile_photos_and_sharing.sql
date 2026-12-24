-- friends.sql（または repair_friends.sql）と accounts_step1.sql の適用後に全体を実行。
begin;

-- プロフィール写真は投稿写真と分離。自分のフォルダにある画像だけを設定できる。
alter table public.profiles add column if not exists avatar_path text
  check (avatar_path is null or avatar_path ~ ('^' || id::text || '/[0-9a-f-]+[.]jpg$'));
grant select (avatar_path), update (avatar_path) on public.profiles to authenticated;
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('profile-photos', 'profile-photos', false, 524288, array['image/jpeg'])
  on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "avatar_insert" on storage.objects;
create policy "avatar_insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'profile-photos' and name ~ ('^' || auth.uid()::text || '/[0-9a-f-]+[.]jpg$'));
drop policy if exists "avatar_select" on storage.objects;
create policy "avatar_select" on storage.objects for select to authenticated
  using (bucket_id = 'profile-photos' and (
    owner_id = auth.uid()::text or exists (
      select 1 from public.profiles p where p.id::text = storage.objects.owner_id
        and p.avatar_path = storage.objects.name
    )
  ));
drop policy if exists "avatar_delete_unused" on storage.objects;
create policy "avatar_delete_unused" on storage.objects for delete to authenticated
  using (bucket_id = 'profile-photos' and owner_id = auth.uid()::text
    and not exists (select 1 from public.profiles p where p.avatar_path = storage.objects.name));

-- 共有先一覧は投稿者だけに見せる。設定がない投稿は本人だけに見える。
do $$
begin
  if to_regclass('public.post_audiences') is null then
    create table public.post_audiences (
      post_id uuid primary key references public.posts(id) on delete cascade,
      share_friends boolean not null,
      group_ids uuid[] not null default '{}'
    );
    -- 初回だけ、既存の投稿に移行時点のグループを登録する。
    insert into public.post_audiences (post_id, share_friends, group_ids)
      select p.id, true, array(select m.group_id from public.group_members m where m.user_id = p.author_id)
      from public.posts p;
  end if;
end;
$$;
alter table public.post_audiences enable row level security;
revoke all on public.post_audiences from public, anon, authenticated;
grant select, insert, update (share_friends, group_ids) on public.post_audiences to authenticated;

drop policy if exists "audience_author" on public.post_audiences;
create policy "audience_author" on public.post_audiences for all to authenticated
  using (exists (select 1 from public.posts p where p.id = post_id and p.author_id = auth.uid()))
  with check (
    exists (select 1 from public.posts p where p.id = post_id and p.author_id = auth.uid())
    and group_ids <@ array(select m.group_id from public.group_members m where m.user_id = auth.uid())
  );

-- posts と post_audiences の RLS の再帰を避ける。閲覧者は常にログイン中の本人。
create or replace function public.post_visible(pid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.posts p
    left join public.post_audiences a on a.post_id = p.id
    where p.id = pid and (
      p.author_id = auth.uid()
      or (a.share_friends and public.is_friend(p.author_id))
      or exists (
        select 1 from public.group_members author
        join public.group_members viewer on viewer.group_id = author.group_id
        where author.user_id = p.author_id and viewer.user_id = auth.uid()
          and author.group_id = any(a.group_ids)
      )
    )
  )
$$;

create or replace function public.can_see_spot(sid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.posts p where p.spot_id = sid and public.post_visible(p.id))
$$;
revoke execute on function public.post_visible(uuid), public.can_see_spot(uuid) from public, anon;
grant execute on function public.post_visible(uuid), public.can_see_spot(uuid) to authenticated;

-- 同行者は post_visible、写真は posts の SELECT、行きたいは can_see_spot に従う。
drop policy if exists "posts_select" on public.posts;
create policy "posts_select" on public.posts for select to authenticated
  using (author_id = auth.uid() or public.post_visible(id));
drop policy if exists "companions_select" on public.post_companions;
create policy "companions_select" on public.post_companions for select to authenticated
  using (public.post_visible(post_id));
do $$
begin
  if to_regprocedure('public.post_in_my_group(uuid)') is not null then
    revoke execute on function public.post_in_my_group(uuid) from public, anon, authenticated;
  end if;
end;
$$;

-- 既存の投稿写真も非公開のまま、閲覧できる投稿に紐づく本人所有の画像だけを共有。
update storage.buckets set public = false where id = 'photos';
drop policy if exists "photos_select" on storage.objects;
create policy "photos_select" on storage.objects for select to authenticated
  using (bucket_id = 'photos' and (
    owner_id = auth.uid()::text or exists (
      select 1 from public.posts p where p.photo_path = storage.objects.name
        and p.author_id::text = storage.objects.owner_id and public.post_visible(p.id)
    )
  ));

-- 旧画面から共有先を指定せず保存することを防ぐ。店舗・投稿・共有先・同行者は同時に保存。
drop function if exists public.save_post(uuid,uuid,jsonb,text,text[],text,uuid[]);
create or replace function public.save_post(
  p_post_id uuid, p_spot_id uuid, p_new_spot jsonb, p_comment text,
  p_tags text[], p_photo_path text, p_companions uuid[], p_share_friends boolean, p_group_ids uuid[]
) returns uuid language plpgsql security invoker set search_path = '' as $$
declare
  sid uuid := p_spot_id;
  pid uuid := p_post_id;
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  if p_share_friends is null or p_group_ids is null or not (
    p_group_ids <@ array(select m.group_id from public.group_members m where m.user_id = auth.uid())
  ) then raise exception 'invalid audience'; end if;
  if p_companions is null or exists (
    select 1 from unnest(p_companions) c(uid)
    where c.uid is null or c.uid = auth.uid() or not (
      (p_share_friends and public.is_friend(c.uid)) or exists (
        select 1 from public.group_members m where m.group_id = any(p_group_ids) and m.user_id = c.uid
      )
    )
  ) then raise exception 'invalid companions'; end if;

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
    delete from public.post_companions where post_id = pid and not (user_id = any(p_companions));
  end if;

  insert into public.post_audiences (post_id, share_friends, group_ids)
    values (pid, p_share_friends, p_group_ids)
    on conflict (post_id) do update set
      share_friends = excluded.share_friends, group_ids = excluded.group_ids;
  insert into public.post_companions (post_id, user_id)
    select distinct pid, c.uid from unnest(p_companions) c(uid)
    where not exists (
      select 1 from public.post_companions pc where pc.post_id = pid and pc.user_id = c.uid
    );
  return sid;
end;
$$;
revoke execute on function public.save_post(uuid,uuid,jsonb,text,text[],text,uuid[],boolean,uuid[]) from public, anon;
grant execute on function public.save_post(uuid,uuid,jsonb,text,text[],text,uuid[],boolean,uuid[]) to authenticated;
notify pgrst, 'reload schema';
commit;
