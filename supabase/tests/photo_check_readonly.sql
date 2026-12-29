-- 再ログイン後も写真が404になる場合に、管理者が SQL Editor で実行する確認用 SELECT。
-- 写真パス、個人情報は表示しない。実ファイルの中身やセッションの有効性は別途確認する。
with refs(bucket, path, expected_owner) as (
  select 'photos', photo_path, author_id::text from public.posts where photo_path is not null
  union all
  select 'profile-photos', avatar_path, id::text from public.profiles where avatar_path is not null
)
select r.bucket, count(*) as total,
  count(*) filter (where r.path !~ '^[a-f0-9-]{32,36}/[a-f0-9-]{32,36}[.]jpg$') as invalid_path,
  count(*) filter (where o.name is null) as missing_object,
  count(*) filter (where o.name is not null and o.owner_id is distinct from r.expected_owner) as owner_mismatch
from refs r
left join storage.objects o on o.bucket_id = r.bucket and o.name = r.path
group by r.bucket order by r.bucket;
