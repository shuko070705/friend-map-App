-- 友達追加：友達コード + 友達同士の投稿の共有
-- SQL Editor に貼って Run（1回だけ）。エラーが出たら全部取り消されるので、再実行できます。

-- ========== 友達コード ==========
alter table public.profiles add column friend_code text unique default substr(md5(gen_random_uuid()::text), 1, 8);
alter table public.profiles alter column friend_code set not null;

-- ========== 友達関係（追加・削除は下の関数経由。双方向に2行ずつ持つ） ==========
create table public.friendships (
  user_id uuid not null references auth.users(id) on delete cascade,
  friend_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, friend_id),
  check (user_id <> friend_id)
);
alter table public.friendships enable row level security;
create policy "friendships_select" on public.friendships for select to authenticated using (user_id = auth.uid());
grant select on public.friendships to authenticated;

-- ========== ヘルパー関数 ==========
create function public.is_friend(uid uuid) returns boolean
language sql security definer stable set search_path = public as $$
  select exists (select 1 from friendships where user_id = auth.uid() and friend_id = uid)
$$;

create function public.shares_group(uid uuid) returns boolean
language sql security definer stable set search_path = public as $$
  select exists (
    select 1 from group_members a join group_members b on a.group_id = b.group_id
    where a.user_id = auth.uid() and b.user_id = uid
  )
$$;

-- 自分のグループのスポット、または「自分・友達・同じグループの人」が投稿したスポットが見える
create function public.can_see_spot(sid uuid) returns boolean
language sql security definer stable set search_path = public as $$
  select exists (
    select 1 from spots s join group_members m on m.group_id = s.group_id
    where s.id = sid and m.user_id = auth.uid()
  ) or exists (
    select 1 from posts p
    where p.spot_id = sid
      and (p.author_id = auth.uid() or public.is_friend(p.author_id) or public.shares_group(p.author_id))
  )
$$;

create function public.post_visible(pid uuid) returns boolean
language sql security definer stable set search_path = public as $$
  select exists (
    select 1 from posts p
    where p.id = pid
      and (p.author_id = auth.uid() or public.is_friend(p.author_id) or public.shares_group(p.author_id))
  )
$$;

-- ========== 友達の追加・削除 ==========
create function public.add_friend(code text) returns uuid
language plpgsql security definer set search_path = public as $$
declare fid uuid;
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  select id into fid from profiles where friend_code = lower(trim(code));
  if fid is null then raise exception 'invalid code'; end if;
  if fid = auth.uid() then raise exception 'self'; end if;
  insert into friendships (user_id, friend_id) values (auth.uid(), fid), (fid, auth.uid()) on conflict do nothing;
  return fid;
end $$;

create function public.remove_friend(target uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  delete from friendships
  where (user_id = auth.uid() and friend_id = target) or (user_id = target and friend_id = auth.uid());
end $$;

revoke execute on function public.add_friend(text) from public, anon;
revoke execute on function public.remove_friend(uuid) from public, anon;
grant execute on function public.add_friend(text) to authenticated;
grant execute on function public.remove_friend(uuid) to authenticated;
grant execute on all functions in schema public to authenticated;

-- ========== ポリシーを「グループ or 友達」に更新 ==========
drop policy "profiles_select" on public.profiles;
create policy "profiles_select" on public.profiles for select to authenticated
  using (id = auth.uid() or public.is_friend(id) or public.shares_group(id));

drop policy "spots_select" on public.spots;
create policy "spots_select" on public.spots for select to authenticated using (public.can_see_spot(id));

drop policy "posts_select" on public.posts;
create policy "posts_select" on public.posts for select to authenticated
  using (author_id = auth.uid() or public.is_friend(author_id) or public.shares_group(author_id));

drop policy "posts_insert" on public.posts;
create policy "posts_insert" on public.posts for insert to authenticated
  with check (public.can_see_spot(spot_id) and author_id = auth.uid());

drop policy "wants_select" on public.wants;
create policy "wants_select" on public.wants for select to authenticated
  using (public.can_see_spot(spot_id) and (user_id = auth.uid() or public.is_friend(user_id) or public.shares_group(user_id)));

drop policy "wants_insert" on public.wants;
create policy "wants_insert" on public.wants for insert to authenticated
  with check (public.can_see_spot(spot_id) and user_id = auth.uid());

drop policy "companions_select" on public.post_companions;
create policy "companions_select" on public.post_companions for select to authenticated
  using (public.post_visible(post_id));

drop policy "companions_insert" on public.post_companions;
create policy "companions_insert" on public.post_companions for insert to authenticated
  with check (
    exists (select 1 from posts p where p.id = post_id and p.author_id = auth.uid())
    and (public.is_friend(user_id) or public.shares_group(user_id))
  );
