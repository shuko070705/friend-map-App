-- Staging 専用・読み取りのみ。staging_seed.sql の後、Phase 2 適用前に全体を実行する。
-- SQL Editor の結果を保存し、移行後の件数・関係と比較する。UUIDやコードは表示しない。
-- 所有者から見た保存内容の確認。各ユーザーとしての RLS の動作確認は別途行う。
with expected_users(label, email) as (
  values ('A','test-a@example.com'), ('B','test-b@example.com'), ('C','test-c@example.com'),
         ('D','test-d@example.com'), ('E','test-e@example.com')
),
actors as (
  select t.label, u.id
  from expected_users t join auth.users u on lower(u.email) = t.email
  join public.profiles p on p.id = u.id
),
teams as (
  select g.id, g.name, creator.label as creator,
         string_agg(m.label, ',' order by m.label) as members,
         count(gm.user_id) as member_count
  from public.groups g
  left join actors creator on creator.id = g.created_by
  left join public.group_members gm on gm.group_id = g.id
  left join actors m on m.id = gm.user_id
  group by g.id, g.name, creator.label
),
cafe as (
  select s.id from public.spots s join actors a on a.id = s.created_by
  where s.name = '[STG-P2] Campus Cafe' and s.group_id is null and a.label = 'A'
),
-- 共有設定の欠落を「自分のみ」と取り違えない。グループは配列の完全一致で判定。
post_details as (
  select p.comment, author.label as author,
    case
      when pa.post_id is null then '設定なし'
      when pa.share_friends and pa.group_ids = '{}'::uuid[] then '友達全員'
      when not pa.share_friends and pa.group_ids = '{}'::uuid[] then '自分のみ'
      when not pa.share_friends and exists (
        select 1 from teams t where t.name = '[STG-P2] ACD' and pa.group_ids = array[t.id]
      ) then 'ACD限定'
      else '想定外の共有先'
    end as audience,
    coalesce((
      select string_agg(who.label, ',' order by who.label)
      from public.post_companions pc join actors who on who.id = pc.user_id
      where pc.post_id = p.id
    ), 'なし') as companions
  from public.posts p join cafe s on s.id = p.spot_id
  join actors author on author.id = p.author_id
  left join public.post_audiences pa on pa.post_id = p.id
),
-- E が友達のどちら側にも登場せず、投稿や同行・保存等にも関与しないことを確認。
involved(id) as (
  select user_id from public.friendships union all select friend_id from public.friendships
  union all select created_by from public.groups
  union all select user_id from public.group_members
  union all select created_by from public.spots
  union all select author_id from public.posts
  union all select user_id from public.post_companions
  union all select user_id from public.wants
),
checks(seq, item, expected, actual) as (
  values
    (1, 'Authユーザー数', '5', (select count(*)::text from auth.users)),
    (2, 'プロフィール数', '5', (select count(*)::text from public.profiles)),
    (3, 'Authとプロフィールの対応', 'A,B,C,D,E', (select string_agg(label, ',' order by label) from actors)),
    (4, '友達関係の行数', '2', (select count(*)::text from public.friendships)),
    (5, '友達の向き', 'A→B,B→A', (
      select string_agg(src.label || '→' || dst.label, ',' order by src.label, dst.label)
      from public.friendships f join actors src on src.id = f.user_id join actors dst on dst.id = f.friend_id
    )),
    (6, 'グループ数', '2', (select count(*)::text from public.groups)),
    (7, '所属の行数', '3', (select count(*)::text from public.group_members)),
    (8, 'ACD の作成者 / 所属者', 'A / A,C,D', (
      select string_agg(creator || ' / ' || members, '; ') from teams where name = '[STG-P2] ACD'
    )),
    (9, 'Empty の作成者 / 所属人数', 'A / 0', (
      select string_agg(creator || ' / ' || member_count::text, '; ') from teams where name = '[STG-P2] Empty'
    )),
    (10, '作成者が在籍しないグループ数', '1', (
      select count(*)::text from public.groups g where not exists (
        select 1 from public.group_members m where m.group_id = g.id and m.user_id = g.created_by
      )
    )),
    (11, 'スポット数', '1', (select count(*)::text from public.spots)),
    (12, '投稿数', '3', (select count(*)::text from public.posts)),
    (13, '共有設定の行数', '3', (select count(*)::text from public.post_audiences)),
    (14, '同行者の行数', '2', (select count(*)::text from public.post_companions)),
    (15, 'Wishlist の行数', '3', (select count(*)::text from public.wants)),
    (16, '同じ店で行きたいを選んだ人', 'A,B,C', (
      select string_agg(a.label, ',' order by a.label) from public.wants w
      join cafe s on s.id = w.spot_id join actors a on a.id = w.user_id where w.status = 'want'
    )),
    (17, 'E が関わる行数', '0', (
      select count(*)::text from involved i join actors a on a.id = i.id where a.label = 'E'
    )),
    (18, '非公開の対象バケット数', '2', (
      select count(*)::text from storage.buckets where id in ('photos','profile-photos') and not public
    )),
    (19, '対象バケットの画像数', '0', (
      select count(*)::text from storage.objects where bucket_id in ('photos','profile-photos')
    ))
),
post_checks(seq, item, expected, actual) as (
  select t.seq, t.title || 'の投稿者 / 共有先 / 同行者', t.expected,
         string_agg(p.author || ' / ' || p.audience || ' / ' || p.companions, '; ')
  from (values
    (20, '友達全員', 'A / 友達全員 / B'),
    (21, 'グループ限定', 'A / ACD限定 / C'),
    (22, '自分のみ', 'A / 自分のみ / なし')
  ) as t(seq, title, expected)
  left join post_details p on p.comment = '[STG-P2] ' || t.title
  group by t.seq, t.title, t.expected
)
select item as "確認項目", expected as "期待値", coalesce(actual, '該当なし') as "実際",
       case when actual = expected then 'OK' else '要確認' end as "判定"
from (select * from checks union all select * from post_checks) results
order by seq;
