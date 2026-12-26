-- Phase 2 と search_quota.sql 適用後に一度だけ実行。既存の画像・投稿には触れない。
begin;
set local lock_timeout = '5s';

do $$
begin
  if to_regprocedure('public.authorize_place_search(boolean)') is null
    or not exists (select from pg_policies where schemaname='storage' and tablename='objects'
      and policyname='phase2_photo_server_only' and permissive='RESTRICTIVE')
  then raise exception 'Phase 2 or search quota missing'; end if;
end $$;

-- 1人あたり2行まで。写真名や閲覧履歴は記録しない。
create table tomo_private.photo_usage (
  actor uuid references auth.users on delete cascade,
  kind text check (kind in ('read','upload')),
  started timestamptz not null,
  hits integer not null,
  primary key (actor, kind)
);
alter table tomo_private.photo_usage enable row level security;
revoke all on tomo_private.photo_usage from public, anon, authenticated;

create function tomo_private.reserve_photo(p_kind text)
returns boolean language plpgsql security definer set search_path='' as $$
declare
  caller uuid := auth.uid();
  t timestamptz := clock_timestamp();
  cap integer;
  span interval;
begin
  if caller is null or coalesce(auth.jwt()->>'is_anonymous','false') <> 'false' then return false; end if;
  if p_kind='read' then
    -- 閲覧は先に Phase 2 のセッション・RLS 判定を通す。
    cap := 300; span := interval '10 minutes';
  elsif p_kind='upload' then
    if not exists (select from auth.sessions s where s.id=(auth.jwt()->>'session_id')::uuid
      and s.user_id=caller and (s.not_after is null or s.not_after>now())) then return false; end if;
    cap := 15; span := interval '1 hour';
  else return false;
  end if;

  insert into tomo_private.photo_usage as u values (caller,p_kind,t,1)
    on conflict (actor,kind) do update set
      hits=case when u.started<=t-span then 1 else u.hits+1 end,
      started=case when u.started<=t-span then t else u.started end
    where u.started<=t-span or u.hits<cap;
  return found;
end $$;
revoke all on function tomo_private.reserve_photo(text) from public, anon, authenticated;
grant execute on function tomo_private.reserve_photo(text) to authenticated;

-- 既存の権限判定をそのまま非公開スキーマへ移し、許可された配信だけを数える。
alter function public.can_read_photo(text,text) set schema tomo_private;
create function public.can_read_photo(p_bucket text,p_path text)
returns boolean language plpgsql volatile security invoker set search_path='' as $$
begin
  if tomo_private.can_read_photo(p_bucket,p_path) is not true then return false; end if;
  if not tomo_private.reserve_photo('read') then
    raise sqlstate 'PT429' using message='photo limit';
  end if;
  return true;
end $$;
revoke all on function public.can_read_photo(text,text) from public, anon, authenticated;
grant execute on function public.can_read_photo(text,text) to authenticated;

-- 既存の所有者・パス・操作制限との AND 条件。失敗した INSERT はカウントもロールバック。
create policy phase3_photo_upload_quota on storage.objects as restrictive
  for insert to authenticated with check (
    case when bucket_id in ('photos','profile-photos')
      then tomo_private.reserve_photo('upload') else true end
  );
notify pgrst, 'reload schema';
commit;
