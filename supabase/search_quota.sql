-- Phase 2 適用済みの環境で、新しい検索 API を有効にする前に一度実行。
-- 現在地・検索語は保存しない。API の呼び出し直前に全サーバー共通で1回分を確保。
begin;
set local lock_timeout = '5s';

create table tomo_private.search_usage (
  actor uuid not null,
  used_at timestamptz not null
);
alter table tomo_private.search_usage enable row level security;
revoke all on tomo_private.search_usage from public, anon, authenticated;

create function tomo_private.authorize_place_search(p_reserve boolean)
returns text language plpgsql security definer set search_path='' as $$
declare
  caller uuid := auth.uid();
  t timestamptz;
begin
  if caller is null or coalesce(auth.jwt()->>'is_anonymous','false') <> 'false'
    or not exists (
      select from auth.sessions s where s.id=(auth.jwt()->>'session_id')::uuid
        and s.user_id=caller and (s.not_after is null or s.not_after>now())
    ) then return 'unauthorized'; end if;

  -- キャッシュ時にも上の認証は実施。外部通信がないので枠は消費しない。
  if p_reserve is false then return 'ok'; end if;
  perform pg_advisory_xact_lock(280521, 1);
  t := clock_timestamp();
  delete from tomo_private.search_usage where used_at <= t - interval '24 hours';
  if (select count(*) >= 2500 or count(*) filter (where actor=caller) >= 250
          or count(*) filter (where used_at > t - interval '1 second') >= 4
      from tomo_private.search_usage)
    then return 'limited'; end if;
  insert into tomo_private.search_usage values (caller, t);
  return 'ok';
end $$;

create function public.authorize_place_search(p_reserve boolean)
returns text language sql security invoker set search_path='' as $$
  select tomo_private.authorize_place_search(p_reserve)
$$;
revoke all on function tomo_private.authorize_place_search(boolean),
  public.authorize_place_search(boolean) from public, anon, authenticated;
grant execute on function tomo_private.authorize_place_search(boolean),
  public.authorize_place_search(boolean) to authenticated;
notify pgrst, 'reload schema';
commit;
