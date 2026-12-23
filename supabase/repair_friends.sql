-- アプリと同じプロジェクトの SQL Editor で、このファイル全体を実行する。
-- 既存の友達コード・友達関係・投稿を残し、friends.sql の不足分を補う。
begin;

do $$
begin
  if to_regclass('public.profiles') is null or to_regclass('public.group_members') is null
     or to_regclass('public.post_companions') is null or to_regclass('public.wants') is null then
    raise exception 'ともマップのテーブルが見つかりません。プロジェクトと schema.sql・step4.sql の適用状況を確認してください。';
  end if;
end;
$$;

-- 42703 の対処。設定済みのコードは変更しない。
alter table public.profiles add column if not exists friend_code text;
alter table public.profiles alter column friend_code set default left(gen_random_uuid()::text, 8);
update public.profiles set friend_code = default where friend_code is null or trim(friend_code) = '';
alter table public.profiles alter column friend_code set not null;
create unique index if not exists profiles_friend_code_key on public.profiles(friend_code);

-- PGRST205 の対処。追加・解除は下の関数だけを通す。
create table if not exists public.friendships (
  user_id uuid not null references auth.users(id) on delete cascade,
  friend_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, friend_id),
  check (user_id <> friend_id)
);
alter table public.friendships enable row level security;
drop policy if exists "friendships_select" on public.friendships;
create policy "friendships_select" on public.friendships for select to authenticated
  using (user_id = auth.uid());
revoke insert, update, delete, truncate on public.friendships from public, anon, authenticated;
grant select on public.friendships to authenticated;

create or replace function public.is_friend(uid uuid) returns boolean
language sql security definer stable set search_path = '' as $$
  select exists (
    select 1 from public.friendships f where f.user_id = auth.uid() and f.friend_id = uid
  )
$$;

create or replace function public.shares_group(uid uuid) returns boolean
language sql security definer stable set search_path = '' as $$
  select exists (
    select 1 from public.group_members a join public.group_members b on a.group_id = b.group_id
    where a.user_id = auth.uid() and b.user_id = uid
  )
$$;

create or replace function public.can_see_spot(sid uuid) returns boolean
language sql security definer stable set search_path = '' as $$
  select public.spot_in_my_group(sid) or exists (
    select 1 from public.posts p where p.spot_id = sid
      and (p.author_id = auth.uid() or public.is_friend(p.author_id) or public.shares_group(p.author_id))
  )
$$;

create or replace function public.post_visible(pid uuid) returns boolean
language sql security definer stable set search_path = '' as $$
  select exists (
    select 1 from public.posts p where p.id = pid
      and (p.author_id = auth.uid() or public.is_friend(p.author_id) or public.shares_group(p.author_id))
  )
$$;

create or replace function public.add_friend(code text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare fid uuid;
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  select p.id into fid from public.profiles p where p.friend_code = lower(trim(code));
  if fid is null then raise exception 'invalid code'; end if;
  if fid = auth.uid() then raise exception 'self'; end if;
  insert into public.friendships (user_id, friend_id)
    values (auth.uid(), fid), (fid, auth.uid()) on conflict do nothing;
  return fid;
end;
$$;

create or replace function public.remove_friend(target uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  delete from public.friendships
    where (user_id = auth.uid() and friend_id = target) or (user_id = target and friend_id = auth.uid());
end;
$$;

revoke execute on function public.is_friend(uuid), public.shares_group(uuid), public.can_see_spot(uuid),
  public.post_visible(uuid), public.add_friend(text), public.remove_friend(uuid) from public, anon;
grant execute on function public.is_friend(uuid), public.shares_group(uuid), public.can_see_spot(uuid),
  public.post_visible(uuid), public.add_friend(text), public.remove_friend(uuid) to authenticated;

-- friends.sql と同じ共有範囲。accounts_step1.sql の個人用スポット・編集・写真のルールは維持。
drop policy if exists "profiles_select" on public.profiles;
create policy "profiles_select" on public.profiles for select to authenticated
  using (id = auth.uid() or public.is_friend(id) or public.shares_group(id));

drop policy if exists "spots_select" on public.spots;
create policy "spots_select" on public.spots for select to authenticated using (public.can_see_spot(id));

drop policy if exists "posts_select" on public.posts;
create policy "posts_select" on public.posts for select to authenticated
  using (author_id = auth.uid() or public.is_friend(author_id) or public.shares_group(author_id));

-- 新しい店への最初の投稿にも対応。spots の RLS で見える店にだけ本人名義で投稿できる。
drop policy if exists "posts_insert" on public.posts;
create policy "posts_insert" on public.posts for insert to authenticated
  with check (author_id = auth.uid() and exists (select 1 from public.spots s where s.id = spot_id));

drop policy if exists "wants_select" on public.wants;
create policy "wants_select" on public.wants for select to authenticated
  using (public.can_see_spot(spot_id) and (user_id = auth.uid() or public.is_friend(user_id) or public.shares_group(user_id)));
drop policy if exists "wants_insert" on public.wants;
create policy "wants_insert" on public.wants for insert to authenticated
  with check (public.can_see_spot(spot_id) and user_id = auth.uid());

drop policy if exists "companions_select" on public.post_companions;
create policy "companions_select" on public.post_companions for select to authenticated
  using (public.post_visible(post_id));
drop policy if exists "companions_insert" on public.post_companions;
create policy "companions_insert" on public.post_companions for insert to authenticated
  with check (
    exists (select 1 from public.posts p where p.id = post_id and p.author_id = auth.uid())
    and (public.is_friend(user_id) or public.shares_group(user_id))
  );

notify pgrst, 'reload schema';
commit;

-- 結果に個人情報や友達コードは表示しない。
select
  has_column_privilege('authenticated', 'public.profiles', 'friend_code', 'select') as "友達コード",
  has_table_privilege('authenticated', 'public.friendships', 'select') as "友達一覧",
  case when to_regprocedure('public.save_post(uuid,uuid,jsonb,text,text[],text,uuid[])') is null
    then 'accounts_step1.sql を実行' else '設定済み' end as "投稿機能";
