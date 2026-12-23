-- ともマップ ステップ3：テーブル + RLS（グループ内だけ読み書き可）
-- Supabase の SQL Editor に丸ごと貼って Run してください。

-- ========== テーブル ==========
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  name text not null,
  face text not null default '🙂',
  color text not null default '#2F5BFF',
  created_at timestamptz not null default now()
);

create table public.groups (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  invite_code text not null unique default substr(md5(gen_random_uuid()::text), 1, 8),
  created_by uuid references auth.users(id) default auth.uid(),
  created_at timestamptz not null default now()
);

create table public.group_members (
  group_id uuid not null references public.groups(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade default auth.uid(),
  joined_at timestamptz not null default now(),
  primary key (group_id, user_id)
);

create table public.spots (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups(id) on delete cascade,
  name text not null,
  lat double precision not null,
  lng double precision not null,
  genre text not null,
  scenes text[] not null default '{}',
  budget_max int,
  created_by uuid references auth.users(id) default auth.uid(),
  created_at timestamptz not null default now()
);

create table public.posts (
  id uuid primary key default gen_random_uuid(),
  spot_id uuid not null references public.spots(id) on delete cascade,
  author_id uuid not null references auth.users(id) default auth.uid(),
  comment text not null default '',
  tags text[] not null default '{}',
  photo_path text,
  visited_at date,
  created_at timestamptz not null default now()
);

create table public.wants (
  spot_id uuid not null references public.spots(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade default auth.uid(),
  status text not null default 'want' check (status in ('want', 'visited')),
  created_at timestamptz not null default now(),
  visited_at timestamptz,
  primary key (spot_id, user_id)
);

-- ========== ヘルパー関数（RLS の再帰を避けるため security definer） ==========
create function public.is_member(gid uuid) returns boolean
language sql security definer stable set search_path = public as $$
  select exists (select 1 from group_members where group_id = gid and user_id = auth.uid())
$$;

create function public.spot_in_my_group(sid uuid) returns boolean
language sql security definer stable set search_path = public as $$
  select exists (
    select 1 from spots s join group_members m on m.group_id = s.group_id
    where s.id = sid and m.user_id = auth.uid()
  )
$$;

-- ========== グループ作成・参加（アプリからはこの関数だけ経由） ==========
create function public.create_group(group_name text) returns uuid
language plpgsql security definer set search_path = public as $$
declare gid uuid;
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  insert into groups (name, created_by) values (trim(group_name), auth.uid()) returning id into gid;
  insert into group_members (group_id, user_id) values (gid, auth.uid());
  return gid;
end $$;

create function public.join_group(code text) returns uuid
language plpgsql security definer set search_path = public as $$
declare gid uuid;
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  select id into gid from groups where invite_code = lower(trim(code));
  if gid is null then raise exception 'invalid code'; end if;
  insert into group_members (group_id, user_id) values (gid, auth.uid()) on conflict do nothing;
  return gid;
end $$;

revoke execute on function public.create_group(text) from public, anon;
revoke execute on function public.join_group(text) from public, anon;
grant execute on function public.create_group(text) to authenticated;
grant execute on function public.join_group(text) to authenticated;

-- ========== 新規ユーザー登録時にプロフィールを自動作成 ==========
create function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  faces text[] := array['🐶','🐱','🐻','🐰','🦊','🐼','🐸','🐵','🦁','🐧'];
  colors text[] := array['#FF7A1A','#E4457B','#1FA37A','#8A5CF6','#2F5BFF','#D9A400'];
begin
  insert into profiles (id, name, face, color) values (
    new.id,
    coalesce(nullif(split_part(coalesce(new.email, ''), '@', 1), ''), 'ともだち'),
    faces[1 + floor(random() * array_length(faces, 1))::int],
    colors[1 + floor(random() * array_length(colors, 1))::int]
  );
  return new;
end $$;

create trigger on_auth_user_created
after insert on auth.users for each row execute function public.handle_new_user();

-- ========== RLS ==========
alter table public.profiles enable row level security;
alter table public.groups enable row level security;
alter table public.group_members enable row level security;
alter table public.spots enable row level security;
alter table public.posts enable row level security;
alter table public.wants enable row level security;

-- profiles：自分 + 同じグループの友達だけ見える。更新は自分だけ
create policy "profiles_select" on public.profiles for select to authenticated using (
  id = auth.uid() or exists (
    select 1 from group_members a join group_members b on a.group_id = b.group_id
    where a.user_id = auth.uid() and b.user_id = profiles.id
  )
);
create policy "profiles_update_own" on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

-- groups / group_members：自分のグループだけ見える（作成・参加は上の関数経由）
create policy "groups_select" on public.groups for select to authenticated using (public.is_member(id));
create policy "members_select" on public.group_members for select to authenticated using (public.is_member(group_id));
create policy "members_leave" on public.group_members for delete to authenticated using (user_id = auth.uid());

-- spots
create policy "spots_select" on public.spots for select to authenticated using (public.is_member(group_id));
create policy "spots_insert" on public.spots for insert to authenticated
  with check (public.is_member(group_id) and created_by = auth.uid());

-- posts
create policy "posts_select" on public.posts for select to authenticated using (public.spot_in_my_group(spot_id));
create policy "posts_insert" on public.posts for insert to authenticated
  with check (public.spot_in_my_group(spot_id) and author_id = auth.uid());
create policy "posts_delete_own" on public.posts for delete to authenticated using (author_id = auth.uid());

-- wants：見るのはグループ内、書き込みは自分の分だけ
create policy "wants_select" on public.wants for select to authenticated using (public.spot_in_my_group(spot_id));
create policy "wants_insert" on public.wants for insert to authenticated
  with check (public.spot_in_my_group(spot_id) and user_id = auth.uid());
create policy "wants_update_own" on public.wants for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "wants_delete_own" on public.wants for delete to authenticated using (user_id = auth.uid());
