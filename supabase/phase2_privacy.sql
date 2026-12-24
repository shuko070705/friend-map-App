-- Phase 2。適用前に PHASE2.md を確認。全体を一度だけ SQL Editor で実行する。
begin;
set local search_path = '';
set local lock_timeout = '10s';

do $$
begin
  if to_regclass('public.post_audiences') is null
    or to_regprocedure('public.save_post(uuid,uuid,jsonb,text,text[],text,uuid[],boolean,uuid[])') is null
    or not exists (select from pg_attribute where attrelid='public.profiles'::regclass
                   and attname='avatar_path' and not attisdropped)
    or (select count(*) from storage.buckets where id in ('photos','profile-photos')) <> 2
    or not (select relrowsecurity from pg_class where oid='storage.objects'::regclass)
    or to_regprocedure('storage.allow_any_operation(text[])') is null then
    raise exception 'Phase 2 の前提がありません。PHASE2.md の適用条件を確認してください。';
  end if;
end $$;

-- 同じ所有者の今後の public テーブルに対する step4 の自動許可を解除。
alter default privileges in schema public revoke select,insert,update,delete on tables from anon, authenticated;
alter default privileges in schema public revoke execute on functions from anon, authenticated;
create schema tomo_private;
revoke all on schema tomo_private from public, anon, authenticated;
grant usage on schema tomo_private to authenticated;

-- 旧ポリシーを既知の名前だけ置換。未確認のポリシーがあれば一括で取り消す。
do $$
declare r record;
begin
  for r in select * from pg_policies where schemaname='public' and tablename in
    ('profiles','groups','group_members','friendships','posts','spots','wants','post_companions','post_audiences')
  loop
    if r.policyname not in (
      'profiles_select','profiles_update_own','groups_select','members_select','members_leave','friendships_select',
      'spots_select','spots_insert','personal_spots_select','personal_spots_insert','posts_insert','posts_select',
      'posts_delete_own','posts_update_own','wants_select','wants_insert','wants_update_own','wants_delete_own',
      'companions_insert','companions_select','companions_delete_own','audience_author'
    ) then raise exception '未知のポリシーがあります。対象テーブル %', r.tablename; end if;
    execute format('drop policy %I on public.%I',r.policyname,r.tablename);
  end loop;
end $$;

revoke all on public.profiles, public.groups, public.group_members, public.friendships, public.posts,
  public.spots, public.wants, public.post_companions, public.post_audiences from public, anon, authenticated;
-- 旧SQLの列単位の権限も解除。
revoke all (friend_code,avatar_path) on public.profiles from public, anon, authenticated;
revoke all (invite_code) on public.groups from public, anon, authenticated;
revoke all (comment,tags,photo_path) on public.posts from public, anon, authenticated;
revoke all (share_friends,group_ids) on public.post_audiences from public, anon, authenticated;
do $$
declare r record;
begin
  for r in select p.oid::regprocedure as fn from pg_proc p
    where p.pronamespace='public'::regnamespace and p.proname in
    ('is_member','spot_in_my_group','post_in_my_group','handle_new_user','is_friend','shares_group',
     'can_see_spot','post_visible','add_friend','remove_friend','join_group','create_group','save_post')
  loop
    execute format('revoke execute on function %s from public, anon, authenticated',r.fn);
  end loop;
end $$;

-- 旧トリガーも名前解決を固定。新しい申請でメールの一部を他人に見せない。
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  insert into public.profiles(id,name,face,color) values (
    new.id,'ともだち',
    (array['🐶','🐱','🐻','🐰','🦊','🐼','🐸','🐵','🦁','🐧'])[1+floor(random()*10)::int],
    (array['#FF7A1A','#E4457B','#1FA37A','#8A5CF6','#2F5BFF','#D9A400'])[1+floor(random()*6)::int]);
  return new;
end $$;

-- 旧コードは閲覧済みの可能性がある。移行時だけ全員のコードを更新、旧招待は無効。
alter table public.profiles alter column friend_code set default right(replace(gen_random_uuid()::text,'-',''),16);
update public.profiles set friend_code=default;
alter table public.groups
  add column admin_id uuid references auth.users(id) on delete set null,
  add column invite_expires_at timestamptz,
  alter column invite_code set default right(replace(gen_random_uuid()::text,'-',''),16);
update public.groups g set admin_id=g.created_by
  where exists(select from public.group_members m where m.group_id=g.id and m.user_id=g.created_by);

-- 申請と回数制限は非公開。拒否・取消後は同じ組み合わせに24時間再申請できない。
create table tomo_private.requests (
  id uuid primary key default gen_random_uuid(),
  sender uuid not null references auth.users on delete cascade,
  recipient uuid references auth.users on delete cascade,
  gid uuid references public.groups on delete cascade,
  sent_at timestamptz not null default now(),
  closed_at timestamptz,
  check ((recipient is null) <> (gid is null) and sender is distinct from recipient),
  unique(sender,gid)
);
create unique index request_pair on tomo_private.requests
  (least(sender,recipient),greatest(sender,recipient)) where recipient is not null;
create table tomo_private.attempts (
  uid uuid primary key references auth.users on delete cascade,
  started timestamptz not null, last_try timestamptz not null, hits int not null
);
alter table tomo_private.requests enable row level security;
alter table tomo_private.attempts enable row level security;
revoke all on all tables in schema tomo_private from public,anon,authenticated;

-- 内部判定はログインした本人を基準にする。旧 public 関数から独立させる。
create function tomo_private.member_of(gid uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(select from public.group_members m where m.group_id=gid and m.user_id=auth.uid())
$$;
create function tomo_private.friend_of(uid uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(select from public.friendships f where f.user_id=auth.uid() and f.friend_id=uid)
$$;
create function tomo_private.visible_post(pid uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(
    select from public.posts p left join public.post_audiences a on a.post_id=p.id
    where p.id=pid and (
      p.author_id=auth.uid()
      or (a.share_friends and tomo_private.friend_of(p.author_id))
      or exists(select from public.group_members author
        join public.group_members viewer using(group_id)
        where author.user_id=p.author_id and viewer.user_id=auth.uid() and author.group_id=any(a.group_ids))
    )
  )
$$;
create function tomo_private.visible_spot(sid uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(select from public.posts p where p.spot_id=sid and tomo_private.visible_post(p.id))
$$;

-- すべての対象で RLS を有効化。閲覧の上限は restrictive (AND)。
-- 後から古い permissive (OR) ポリシーが追加されても上限を超えられない。
do $$
declare t text;
begin
  foreach t in array array['profiles','groups','group_members','friendships','posts','spots','wants',
                            'post_companions','post_audiences'] loop
    execute format('alter table public.%I enable row level security',t);
    execute format('create policy phase2_read on public.%I for select to authenticated using (true)',t);
  end loop;
end $$;
create policy phase2_limit on public.profiles as restrictive for select to authenticated using (
  id=auth.uid() or tomo_private.friend_of(id) or exists(
    select from public.group_members m where m.user_id=profiles.id and tomo_private.member_of(m.group_id))
);
create policy phase2_limit on public.groups as restrictive for select to authenticated using (tomo_private.member_of(id));
create policy phase2_limit on public.group_members as restrictive for select to authenticated using (tomo_private.member_of(group_id));
create policy phase2_limit on public.friendships as restrictive for select to authenticated using (user_id=auth.uid());
create policy phase2_limit on public.posts as restrictive for select to authenticated using (tomo_private.visible_post(id));
create policy phase2_limit on public.spots as restrictive for select to authenticated using (tomo_private.visible_spot(id));
create policy phase2_limit on public.post_companions as restrictive for select to authenticated using (tomo_private.visible_post(post_id));
create policy phase2_limit on public.post_audiences as restrictive for select to authenticated using (
  exists(select from public.posts p where p.id=post_id and p.author_id=auth.uid())
);
create policy phase2_limit on public.wants as restrictive for select to authenticated using (
  tomo_private.visible_spot(spot_id) and (user_id=auth.uid() or (status='want' and tomo_private.friend_of(user_id)))
);

grant select(id,name,face,color,avatar_path), update(name,avatar_path) on public.profiles to authenticated;
grant select(id,name) on public.groups to authenticated;
-- 同じ店に別の人の投稿があっても、最初の登録者や旧グループIDを店舗から推測させない。
grant select(id,name,lat,lng,genre,scenes,budget_max) on public.spots to authenticated;
grant select(spot_id,user_id,status) on public.wants to authenticated;
grant select on public.group_members,public.friendships,public.posts,public.post_companions,
  public.post_audiences to authenticated;
grant delete on public.posts, public.wants to authenticated;
grant insert(spot_id,user_id,status),update(spot_id,user_id,status) on public.wants to authenticated;
create policy edit_self on public.profiles for update to authenticated using(id=auth.uid()) with check(id=auth.uid());
create policy delete_own on public.posts for delete to authenticated using(author_id=auth.uid());
create policy save_want on public.wants for insert to authenticated
  with check(user_id=auth.uid() and status='want' and tomo_private.visible_spot(spot_id));
create policy edit_want on public.wants for update to authenticated using(user_id=auth.uid())
  with check(user_id=auth.uid() and status='want' and tomo_private.visible_spot(spot_id));
create policy remove_want on public.wants for delete to authenticated using(user_id=auth.uid());

create function tomo_private.check_profile() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.name is distinct from old.name and (new.name !~ '[^[:space:]]' or length(new.name)>20
    or new.name ~ '[[:cntrl:]]') then raise exception 'invalid name'; end if;
  if new.avatar_path is distinct from old.avatar_path and new.avatar_path is not null and not exists(
    select from storage.objects where bucket_id='profile-photos' and name=new.avatar_path and owner_id=new.id::text
  ) then raise exception 'invalid photo'; end if;
  return new;
end $$;
create trigger phase2_profile before update of name,avatar_path on public.profiles
  for each row execute function tomo_private.check_profile();

-- 設定画面だけに必要な情報。未承認の相手は表示名と照合用の末尾だけを返す。
create function tomo_private.network_settings() returns jsonb
language sql stable security definer set search_path='' as $$
  select jsonb_build_object(
    'code',me.friend_code,'suffix',right(me.id::text,6),
    'requests',coalesce((
      select jsonb_agg(jsonb_build_object('id',r.id,'outgoing',r.sender=me.id,
          'person',p.name,'suffix',right(p.id::text,6),'groupId',r.gid,'groupName',g.name) order by r.sent_at desc)
      from tomo_private.requests r left join public.groups g on g.id=r.gid
      left join public.profiles p on p.id=case when r.sender=me.id then r.recipient else r.sender end
      where r.closed_at is null and (r.gid is null or g.invite_expires_at>now())
        and (me.id in (r.sender,r.recipient) or (g.admin_id=me.id and tomo_private.member_of(g.id)))
    ),'[]'::jsonb),
    'groups',coalesce((
      select jsonb_agg(jsonb_build_object(
        'id',g.id,'name',g.name,'admin',coalesce(g.admin_id=me.id,false),
        'invite',case when g.admin_id=me.id and g.invite_expires_at>now() then g.invite_code end,
        'expires',case when g.admin_id=me.id then g.invite_expires_at end,
        'members',case when g.admin_id=me.id then (
          select jsonb_agg(m.user_id order by m.joined_at) from public.group_members m where m.group_id=g.id
        ) else '[]'::jsonb end
      ) order by g.name,g.id) from public.groups g where tomo_private.member_of(g.id)
    ),'[]'::jsonb)
  ) from public.profiles me where me.id=auth.uid()
$$;

-- 失敗時も回数を記録するため、無効コードは例外ではなく結果を返す。
create function tomo_private.request_access(kind text,code text) returns text
language plpgsql security definer set search_path='' as $$
declare
  me uuid:=auth.uid(); target uuid; grp uuid; normalized text; ts timestamptz:=clock_timestamp();
begin
  if me is null then raise exception 'not signed in'; end if;
  insert into tomo_private.attempts as a values(me,ts,ts,1)
  on conflict(uid) do update set
    started=case when a.started<=ts-interval '15 minutes' then ts else a.started end,
    hits=case when a.started<=ts-interval '15 minutes' then 1 else a.hits+1 end,last_try=ts
  where a.last_try<=ts-interval '5 seconds' and (a.hits<10 or a.started<=ts-interval '15 minutes');
  if not found then return 'limited'; end if;
  if code is null or octet_length(code)>64 then return 'invalid'; end if;
  normalized:=lower(btrim(code));
  if normalized !~ '^[0-9a-f]{16}$' then return 'invalid'; end if;
  if kind='friend' then
    select id into target from public.profiles where friend_code=normalized for update;
    if target is null then return 'invalid'; end if;
    if target=me then return 'self'; end if;
    if tomo_private.friend_of(target) then return 'already'; end if;
  elsif kind='group' then
    select id into grp from public.groups where invite_code=normalized and invite_expires_at>ts
      and admin_id is not null for update;
    if grp is null then return 'invalid'; end if;
    if tomo_private.member_of(grp) then return 'already'; end if;
  else return 'invalid';
  end if;
  delete from tomo_private.requests r where r.closed_at<=ts-interval '24 hours' and (
    (r.gid=grp and r.sender=me) or (r.sender=me and r.recipient=target) or (r.sender=target and r.recipient=me)
  );
  insert into tomo_private.requests(sender,recipient,gid) values(me,target,grp) on conflict do nothing;
  if not found then return 'pending_or_recent'; end if;
  return 'sent';
end $$;

create function tomo_private.respond_request(request_id uuid,decision text) returns void
language plpgsql security definer set search_path='' as $$
declare
  me uuid:=auth.uid(); req tomo_private.requests; grp public.groups;
begin
  if me is null or decision is null or decision not in ('approve','reject','cancel') then
    raise exception 'invalid request';
  end if;
  -- 招待の更新・失効と同じ順にロックし、古い申請への承認を防ぐ。
  select g.* into grp from public.groups g join tomo_private.requests r on r.gid=g.id
    where r.id=request_id and me in (r.sender,g.admin_id) for update of g;
  select * into req from tomo_private.requests r where r.id=request_id and r.closed_at is null
    and (me in (r.sender,r.recipient) or r.gid=grp.id) for update;
  if not found then raise exception 'invalid request'; end if;
  if decision='cancel' then
    if req.sender<>me then raise exception 'invalid request'; end if;
  elsif req.sender=me or (req.gid is null and req.recipient is distinct from me)
    or (req.gid is not null and (grp.admin_id is distinct from me or not tomo_private.member_of(grp.id)
         or grp.invite_expires_at is null or grp.invite_expires_at<=clock_timestamp())) then
    raise exception 'invalid request';
  end if;
  if decision='approve' then
    if req.gid is null then
      insert into public.friendships(user_id,friend_id) values(me,req.sender),(req.sender,me);
    else
      insert into public.group_members(group_id,user_id) values(req.gid,req.sender);
    end if;
    delete from tomo_private.requests where id=request_id;
  else
    update tomo_private.requests set closed_at=now() where id=request_id;
  end if;
end $$;

create function tomo_private.renew_friend_code() returns void
language plpgsql security definer set search_path='' as $$
begin
  update public.profiles set friend_code=default where id=auth.uid();
  if not found then raise exception 'not signed in'; end if;
  delete from tomo_private.requests where recipient=auth.uid() and closed_at is null;
end $$;

create function tomo_private.remove_friend(target uuid) returns void
language plpgsql security definer set search_path='' as $$
begin
  delete from public.friendships f where (f.user_id=auth.uid() and f.friend_id=target)
    or (f.user_id=target and f.friend_id=auth.uid());
  if not found then raise exception 'invalid friend'; end if;
end $$;

create function tomo_private.create_group(group_name text) returns uuid
language plpgsql security definer set search_path='' as $$
declare gid uuid;
begin
  if auth.uid() is null or group_name is null or length(group_name)>40 or group_name !~ '[^[:space:]]'
      or group_name ~ '[[:cntrl:]]' then raise exception 'invalid group'; end if;
  insert into public.groups(name,created_by,admin_id,invite_expires_at)
    values(btrim(group_name),auth.uid(),auth.uid(),now()+interval '7 days') returning id into gid;
  insert into public.group_members(group_id,user_id) values(gid,auth.uid());
  return gid;
end $$;

create function tomo_private.manage_group(gid uuid,action text,target uuid) returns void
language plpgsql security definer set search_path='' as $$
declare me uuid:=auth.uid(); admin uuid;
begin
  if me is null or not tomo_private.member_of(gid) then raise exception 'invalid group'; end if;
  select admin_id into admin from public.groups where id=gid for update;
  if not found or not tomo_private.member_of(gid) then raise exception 'invalid group'; end if;
  if action='leave' then
    if admin=me then
      if exists(select from public.group_members where group_id=gid and user_id<>me) then
        raise exception 'transfer first';
      end if;
      update public.groups set admin_id=null,invite_expires_at=null where id=gid;
      delete from tomo_private.requests where requests.gid=manage_group.gid and closed_at is null;
    end if;
    target:=me;
  elsif admin is distinct from me then raise exception 'invalid group';
  elsif action in ('renew','revoke') then
    update public.groups set invite_code=default,
      invite_expires_at=case when action='renew' then now()+interval '7 days' end where id=gid;
    delete from tomo_private.requests where requests.gid=manage_group.gid and closed_at is null;
    return;
  elsif action in ('transfer','remove') and target<>me and exists(
    select from public.group_members where group_id=gid and user_id=target
  ) then
    if action='transfer' then
      update public.groups set admin_id=target,invite_expires_at=null where id=gid;
      delete from tomo_private.requests where requests.gid=manage_group.gid and closed_at is null;
      return;
    end if;
  else raise exception 'invalid group';
  end if;
  delete from public.group_members where group_id=gid and user_id=target;
  -- 退出した投稿者の投稿は、再参加してもこのグループへ自動で再公開しない。
  update public.post_audiences a set group_ids=array_remove(a.group_ids,gid)
    from public.posts p where p.id=a.post_id and p.author_id=target and gid=any(a.group_ids);
end $$;

-- 保存はこの処理だけ。認証者・共有先・同行者・写真の所有者を確かめてから一括保存。
create function tomo_private.save_post(
  p_post_id uuid, p_spot_id uuid, p_new_spot jsonb, p_comment text, p_tags text[],
  p_photo_path text, p_companions uuid[], p_share_friends boolean, p_group_ids uuid[]
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  me uuid:=auth.uid(); sid uuid:=p_spot_id; pid uuid:=p_post_id; old_post public.posts;
  place text:=p_new_spot->>'name'; genre text:=p_new_spot->>'genre'; scene text:=p_new_spot->>'scene';
  lat float8; lng float8; budget int;
begin
  if me is null then raise exception 'not signed in'; end if;
  if pid is not null then
    select * into old_post from public.posts p where p.id=pid and p.spot_id=sid and p.author_id=me for update;
    if not found then raise exception 'invalid post'; end if;
  end if;
  if p_comment is null or length(p_comment)>80 or p_comment ~ '[[:cntrl:]]'
    or p_tags is null or cardinality(p_tags)>6 or array_ndims(p_tags)>1
    or cardinality(p_tags)<>(select count(distinct t) from unnest(p_tags) t)
    or exists(select from unnest(p_tags) t where length(t)>30 or t ~ '[[:cntrl:]]' or
       (t not in ('#神コスパ','#リピ確定','#2次会向き','#デート向き','#勉強できる','#ボリューム満点')
        and not coalesce(t=any(old_post.tags),false)))
  then raise exception 'invalid content'; end if;
  if p_share_friends is null or p_group_ids is null or array_ndims(p_group_ids)>1
     or cardinality(p_group_ids)>50 or cardinality(p_group_ids)<>(
       select count(*) from public.group_members m where m.user_id=me and m.group_id=any(p_group_ids)
     ) then raise exception 'invalid audience'; end if;
  -- 退出時の共有先更新が保存より先なら再検証で拒否、後なら退出処理で共有を外す。
  perform 1 from public.group_members m where m.user_id=me and m.group_id=any(p_group_ids) for key share;
  if exists(select from unnest(p_group_ids) g where not tomo_private.member_of(g)) then
    raise exception 'invalid audience';
  end if;
  if p_companions is null or array_ndims(p_companions)>1 or cardinality(p_companions)>100
    or cardinality(p_companions)<>(select count(distinct c) from unnest(p_companions) c)
    or exists(select from unnest(p_companions) c where c=me or not (
      (p_share_friends and tomo_private.friend_of(c)) or exists(
        select from public.group_members m where m.group_id=any(p_group_ids) and m.user_id=c)))
  then raise exception 'invalid companions'; end if;
  if p_photo_path is not null then
    -- 古いグループフォルダの写真は同じ投稿で、本人所有のままなら維持できる。
    if p_photo_path is distinct from old_post.photo_path
       and p_photo_path !~ ('^'||me::text||'/([0-9a-f]{32}|[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12})[.]jpg$')
    then raise exception 'invalid photo'; end if;
    -- 同じファイルで同時に2件の投稿を作って別の公開範囲に流用するのを防ぐ。
    perform pg_advisory_xact_lock(hashtextextended(p_photo_path,0));
    perform 1 from storage.objects o where o.bucket_id='photos' and o.name=p_photo_path and o.owner_id=me::text;
    if not found or exists(select from public.posts p where p.photo_path=p_photo_path and p.id is distinct from pid)
    then raise exception 'invalid photo'; end if;
  end if;
  if sid is null then
    if p_new_spot is null or jsonb_typeof(p_new_spot)<>'object'
      or not (p_new_spot ?& array['name','genre','scene','lat','lng','budget'])
      or p_new_spot - array['name','genre','scene','lat','lng','budget'] <> '{}'::jsonb
      or jsonb_typeof(p_new_spot->'name')<>'string' or length(place)>150 or place !~ '[^[:space:]]'
      or place ~ '[[:cntrl:]]' or genre is null or genre not in ('ramen','don','cafe','sweets','izakaya')
      or scene is distinct from (case when genre in ('cafe','sweets') then 'cafe'
                                     when genre='izakaya' then 'drink' else 'lunch' end)
      or jsonb_typeof(p_new_spot->'lat')<>'number' or jsonb_typeof(p_new_spot->'lng')<>'number'
      or jsonb_typeof(p_new_spot->'budget')<>'number'
    then raise exception 'invalid spot'; end if;
    lat:=(p_new_spot->>'lat')::float8; lng:=(p_new_spot->>'lng')::float8; budget:=(p_new_spot->>'budget')::int;
    if lat not between -90 and 90 or lng not between -180 and 180 or budget not in (10,20,30,50)
      then raise exception 'invalid spot'; end if;
    insert into public.spots(name,lat,lng,genre,scenes,budget_max,created_by)
    values(btrim(place),lat,lng,genre,array[scene],budget,me) returning id into sid;
  elsif p_new_spot is not null or not tomo_private.visible_spot(sid) then raise exception 'invalid spot';
  end if;
  if pid is null then
    insert into public.posts(spot_id,author_id,comment,tags,photo_path)
      values(sid,me,p_comment,p_tags,p_photo_path) returning id into pid;
  else
    update public.posts set comment=p_comment,tags=p_tags,photo_path=p_photo_path where id=pid and author_id=me;
    delete from public.post_companions where post_id=pid and not (user_id=any(p_companions));
  end if;
  insert into public.post_audiences(post_id,share_friends,group_ids) values(pid,p_share_friends,p_group_ids)
    on conflict(post_id) do update set share_friends=excluded.share_friends,group_ids=excluded.group_ids;
  insert into public.post_companions(post_id,user_id) select pid,c from unnest(p_companions) c on conflict do nothing;
  return jsonb_build_object('spot_id',sid,'post_id',pid);
end $$;

-- 写真は非公開。認証付きの取得だけを許可し、共有用の署名URLは新規発行させない。
update storage.buckets set public=false where id in ('photos','profile-photos');
update storage.buckets set file_size_limit=least(coalesce(file_size_limit,5242880),5242880),
  allowed_mime_types=array['image/jpeg'] where id='photos';
drop policy if exists photos_insert on storage.objects;
drop policy if exists photos_select on storage.objects;
drop policy if exists photos_delete_unused on storage.objects;
drop policy if exists avatar_insert on storage.objects;
drop policy if exists avatar_select on storage.objects;
drop policy if exists avatar_delete_unused on storage.objects;

create policy phase2_storage_anon on storage.objects as restrictive to anon
  using(bucket_id not in ('photos','profile-photos')) with check(bucket_id not in ('photos','profile-photos'));
create policy phase2_storage_update on storage.objects as restrictive for update to authenticated
  using(bucket_id not in ('photos','profile-photos')) with check(bucket_id not in ('photos','profile-photos'));
create policy phase2_storage_read on storage.objects for select to authenticated
  using(bucket_id in ('photos','profile-photos'));
create policy phase2_storage_read_limit on storage.objects as restrictive for select to authenticated using (
  bucket_id not in ('photos','profile-photos') or (
    auth.uid() is not null and storage.allow_any_operation(array['object.get_authenticated','object.get_authenticated_info','object.delete_many'])
    and (
      owner_id=auth.uid()::text or
      (bucket_id='photos' and exists(
        select from public.posts p where p.photo_path=objects.name and p.author_id::text=objects.owner_id
      )) or (bucket_id='profile-photos' and exists(
        select from public.profiles p where p.id::text=objects.owner_id and p.avatar_path=objects.name
      ))
    )
  )
);
create policy phase2_storage_add on storage.objects for insert to authenticated
  with check(bucket_id in ('photos','profile-photos'));
create policy phase2_storage_add_limit on storage.objects as restrictive for insert to authenticated with check(
  bucket_id not in ('photos','profile-photos') or (
    storage.allow_any_operation(array['object.upload']) and owner_id=auth.uid()::text
    and name ~ ('^'||auth.uid()::text||'/([0-9a-f]{32}|[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12})[.]jpg$')
  )
);
create policy phase2_storage_remove on storage.objects for delete to authenticated using(bucket_id in ('photos','profile-photos'));
create policy phase2_storage_remove_limit on storage.objects as restrictive for delete to authenticated using (
  bucket_id not in ('photos','profile-photos') or (
    owner_id=auth.uid()::text and storage.allow_any_operation(array['object.delete_many'])
    and ((bucket_id='photos' and not exists(select from public.posts p where p.photo_path=objects.name))
      or (bucket_id='profile-photos' and not exists(select from public.profiles p where p.avatar_path=objects.name)))
  )
);

-- 公開関数には所有者権限を持たせない。旧版と異なる戻り値で再適用を拒否する。
-- PostgreSQL は CREATE OR REPLACE で戻り値を変更できず、旧SQL全体がロールバックされる。
drop function if exists public.add_friend(text);
drop function if exists public.join_group(text);
drop function if exists public.save_post(uuid,uuid,jsonb,text,text[],text,uuid[]);
drop function public.save_post(uuid,uuid,jsonb,text,text[],text,uuid[],boolean,uuid[]);

-- accounts_step1.sql に対する置き換え防止用。7引数版には実行権を付けない。
create function public.save_post(uuid,uuid,jsonb,text,text[],text,uuid[]) returns void
language plpgsql security invoker set search_path='' as $$
begin raise exception 'obsolete'; end $$;
revoke execute on function public.save_post(uuid,uuid,jsonb,text,text[],text,uuid[]) from public,anon,authenticated;

create function public.network_settings() returns jsonb
language sql stable security invoker set search_path='' as $$ select tomo_private.network_settings() $$;
create function public.renew_friend_code() returns void
language sql security invoker set search_path='' as $$ select tomo_private.renew_friend_code() $$;
create function public.add_friend(code text) returns text
language sql security invoker set search_path='' as $$ select tomo_private.request_access('friend',code) $$;
create function public.join_group(code text) returns text
language sql security invoker set search_path='' as $$ select tomo_private.request_access('group',code) $$;
create function public.respond_request(request_id uuid,decision text) returns void
language sql security invoker set search_path='' as $$ select tomo_private.respond_request(request_id,decision) $$;
create or replace function public.remove_friend(target uuid) returns void
language sql security invoker set search_path='' as $$ select tomo_private.remove_friend(target) $$;
create or replace function public.create_group(group_name text) returns uuid
language sql security invoker set search_path='' as $$ select tomo_private.create_group(group_name) $$;
create function public.manage_group(gid uuid,action text,target uuid) returns void
language sql security invoker set search_path='' as $$ select tomo_private.manage_group(gid,action,target) $$;
create function public.save_post(
  p_post_id uuid,p_spot_id uuid,p_new_spot jsonb,p_comment text,p_tags text[],
  p_photo_path text,p_companions uuid[],p_share_friends boolean,p_group_ids uuid[]
) returns jsonb language sql security invoker set search_path='' as $$
  select tomo_private.save_post(p_post_id,p_spot_id,p_new_spot,p_comment,p_tags,p_photo_path,
    p_companions,p_share_friends,p_group_ids)
$$;

revoke execute on all functions in schema tomo_private from public,anon,authenticated;
grant execute on function tomo_private.member_of(uuid),tomo_private.friend_of(uuid),
  tomo_private.visible_post(uuid),tomo_private.visible_spot(uuid),tomo_private.network_settings(),
  tomo_private.renew_friend_code(),tomo_private.request_access(text,text),
  tomo_private.respond_request(uuid,text),tomo_private.remove_friend(uuid),tomo_private.create_group(text),
  tomo_private.manage_group(uuid,text,uuid),tomo_private.save_post(uuid,uuid,jsonb,text,text[],text,uuid[],boolean,uuid[])
  to authenticated;
revoke execute on function public.network_settings(),public.renew_friend_code(),public.add_friend(text),
  public.join_group(text),public.respond_request(uuid,text),public.remove_friend(uuid),public.create_group(text),
  public.manage_group(uuid,text,uuid),public.save_post(uuid,uuid,jsonb,text,text[],text,uuid[],boolean,uuid[])
  from public,anon,authenticated;
grant execute on function public.network_settings(),public.renew_friend_code(),public.add_friend(text),
  public.join_group(text),public.respond_request(uuid,text),public.remove_friend(uuid),public.create_group(text),
  public.manage_group(uuid,text,uuid),public.save_post(uuid,uuid,jsonb,text,text[],text,uuid[],boolean,uuid[])
  to authenticated;

do $$
begin
  if has_column_privilege('authenticated','public.profiles','friend_code','select')
    or has_column_privilege('authenticated','public.groups','invite_code','select')
    or has_any_column_privilege('authenticated','public.posts','update')
    or has_any_column_privilege('authenticated','public.post_audiences','insert')
    or has_function_privilege('anon','public.network_settings()','execute')
    or has_function_privilege('authenticated','public.add_friend(text)','execute') is not true
  then raise exception 'Phase 2 の権限設定を確認してください'; end if;
end $$;
notify pgrst,'reload schema';
commit;
