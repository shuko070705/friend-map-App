-- ステップ4：同行者タグ + 写真ストレージ
-- SQL Editor に貼って Run（1回だけ）

-- 同行者タグ（投稿ごとに「一緒に行った友達」）
create table public.post_companions (
  post_id uuid not null references public.posts(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  primary key (post_id, user_id)
);
alter table public.post_companions enable row level security;

create function public.post_in_my_group(pid uuid) returns boolean
language sql security definer stable set search_path = public as $$
  select exists (
    select 1 from posts p join spots s on s.id = p.spot_id
    join group_members m on m.group_id = s.group_id
    where p.id = pid and m.user_id = auth.uid()
  )
$$;

create policy "companions_select" on public.post_companions for select to authenticated
  using (public.post_in_my_group(post_id));

-- 追加できるのは「自分の投稿」に「同じグループの友達」だけ
create policy "companions_insert" on public.post_companions for insert to authenticated
  with check (
    exists (select 1 from posts p where p.id = post_id and p.author_id = auth.uid())
    and user_id in (
      select m.user_id from group_members m
      join spots s on s.group_id = m.group_id
      join posts p on p.spot_id = s.id
      where p.id = post_id
    )
  );

-- 今後作るテーブルにも権限が付くように
alter default privileges in schema public grant select, insert, update, delete on tables to authenticated;
grant select, insert, delete on public.post_companions to authenticated;

-- 写真置き場（公開バケット。URLを知っている人だけが見られる）
insert into storage.buckets (id, name, public) values ('photos', 'photos', true)
on conflict (id) do nothing;

-- アップロードできるのは「自分のグループのフォルダ」だけ
create policy "photos_insert" on storage.objects for insert to authenticated
  with check (
    bucket_id = 'photos'
    and public.is_member(((storage.foldername(name))[1])::uuid)
  );
