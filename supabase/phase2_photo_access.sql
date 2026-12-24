-- Apply AFTER phase2_privacy.sql, with the corresponding app release.
-- Never run the old Storage policies again. This migration moves no objects.
begin;
set local lock_timeout = '5s';

do $$
begin
  if to_regprocedure('tomo_private.visible_post(uuid)') is null
    or not exists (select from pg_policies where schemaname='storage' and tablename='objects'
        and policyname='phase2_storage_read_limit' and permissive='RESTRICTIVE')
    or (select count(*) from storage.buckets where id in ('photos','profile-photos')) <> 2
    or not (select relrowsecurity from pg_class where oid='storage.objects'::regclass)
  then raise exception 'Phase 2 Storage prerequisites missing'; end if;
end $$;

update storage.buckets
  set public=false, allowed_mime_types=array['image/jpeg']::text[],
      file_size_limit=case when id='photos' then 5242880 else 524288 end
  where id in ('photos','profile-photos');

-- Keep the original restrictive policy. The extra AND only lets an owner
-- select an object as part of a deletion. The existing DELETE policy also
-- requires that nothing references it. No direct downloads, lists or signing.
drop policy if exists phase2_photo_server_only on storage.objects;
create policy phase2_photo_server_only on storage.objects as restrictive
  for select to authenticated using (
    bucket_id not in ('photos','profile-photos') or (
      owner_id=auth.uid()::text and storage.allow_any_operation(array['object.delete_many'])
    )
  );

-- The caller's session must still be active. Only this narrow helper needs
-- access to Auth and Storage metadata outside the caller's RLS visibility.
create or replace function tomo_private.photo_matches(p_bucket text, p_path text, p_owner uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists (
    select from auth.sessions s where s.id=(auth.jwt()->>'session_id')::uuid
      and s.user_id=auth.uid() and (s.not_after is null or s.not_after>now())
      and coalesce(auth.jwt()->>'is_anonymous','false')='false'
  ) and exists (
    select from storage.objects o where o.bucket_id=p_bucket and o.name=p_path
      and o.owner_id=p_owner::text and o.bucket_id in ('photos','profile-photos')
  )
$$;
revoke all on function tomo_private.photo_matches(text,text,uuid) from public,anon,authenticated;
grant execute on function tomo_private.photo_matches(text,text,uuid) to authenticated;

-- SECURITY INVOKER is important: posts and profiles use the exact RLS rules
-- that govern the map. Detached objects aren't downloadable even by their owner.
create or replace function public.can_read_photo(p_bucket text, p_path text)
returns boolean language sql stable security invoker set search_path='' as $$
  select case
    when p_path is null or length(p_path)>100 then false
    when p_bucket='photos' then exists (
      select from public.posts p where p.photo_path=p_path
        and tomo_private.photo_matches(p_bucket,p_path,p.author_id)
    )
    when p_bucket='profile-photos' then exists (
      select from public.profiles p where p.avatar_path=p_path
        and tomo_private.photo_matches(p_bucket,p_path,p.id)
    )
    else false end
$$;
revoke all on function public.can_read_photo(text,text) from public,anon,authenticated;
grant execute on function public.can_read_photo(text,text) to authenticated;
notify pgrst, 'reload schema';
commit;
