-- Phase 2 適用前の Staging 専用。SQL Editor でプロジェクト名を確認し、全体を実行する。
-- 対象はテスト用の5人だけが登録済みで、アプリデータが空の環境。
-- 実行後は staging_verify.sql で確認する。Auth、プロフィール、Storage、権限は変更しない。
begin;
set local search_path = '';

do $seed$
declare
  a uuid;
  b uuid;
  c uuid;
  d uuid;
  e uuid;
  team_id uuid;
  cafe_id uuid;
  friends_post uuid;
  group_post uuid;
  private_post uuid;
begin
  if to_regnamespace('tomo_private') is not null or exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'groups' and column_name = 'admin_id'
  ) then
    raise exception 'Phase 2 適用後の環境には投入できません。';
  end if;
  if to_regclass('public.post_audiences') is null or to_regclass('public.post_companions') is null
     or to_regclass('public.friendships') is null then
    raise exception '移行前のテーブルが不足しています。復元したスキーマを確認してください。';
  end if;

  -- 本番への誤投入を避ける。UUIDはこのプロジェクトのAuthからのみ取得する。
  if (select count(*) from auth.users) <> 5 or (select count(*) from public.profiles) <> 5 then
    raise exception 'Authとprofilesがテスト用の5人だけのStagingで実行してください。';
  end if;
  begin
    select id into strict a from auth.users where lower(email) = 'test-a@example.com';
    select id into strict b from auth.users where lower(email) = 'test-b@example.com';
    select id into strict c from auth.users where lower(email) = 'test-c@example.com';
    select id into strict d from auth.users where lower(email) = 'test-d@example.com';
    select id into strict e from auth.users where lower(email) = 'test-e@example.com';
  exception when no_data_found or too_many_rows then
    raise exception 'test-a から test-e のメールに一致するAuthユーザーが各1人必要です。';
  end;
  if (select count(*) from public.profiles where id in (a,b,c,d,e)) <> 5 then
    raise exception '5人のプロフィールが揃っていません。';
  end if;

  -- 二重実行でも重複を作らない。既存データは修正・削除せずに止める。
  perform pg_advisory_xact_lock(hashtextextended('tomo.phase2.staging_seed', 0));
  if exists (select 1 from public.spots where name = '[STG-P2] Campus Cafe') then
    raise notice 'テスト用スポットが作成済みです。追加せずに終了します。staging_verify.sql で確認してください。';
    return;
  end if;
  if exists (select 1 from public.friendships) or exists (select 1 from public.groups)
     or exists (select 1 from public.spots) then
    raise exception '既存の友達・グループ・スポットがあります。データを混在させないため投入を中止しました。';
  end if;

  -- 友達1組は双方向の2行。Eには一切の関係を作らない。
  insert into public.friendships (user_id, friend_id) values (a,b), (b,a);

  insert into public.groups (name, created_by) values ('[STG-P2] ACD', a)
    returning id into team_id;
  insert into public.group_members (group_id, user_id) values (team_id,a), (team_id,c), (team_id,d);
  -- 作成者Aもすでに退出。移行後も自動で管理者が付かないケース。
  insert into public.groups (name, created_by) values ('[STG-P2] Empty', a);

  -- 同じ店で3種類の公開範囲を比較する。店自体は旧グループに紐付けない。
  insert into public.spots (group_id, name, lat, lng, genre, scenes, budget_max, created_by)
    values (null, '[STG-P2] Campus Cafe', 44.974, -93.235, 'cafe', array['cafe'], 10, a)
    returning id into cafe_id;

  insert into public.posts (spot_id, author_id, comment, tags, created_at)
    values (cafe_id, a, '[STG-P2] 友達全員', array['#リピ確定'], now() - interval '2 minutes')
    returning id into friends_post;
  insert into public.posts (spot_id, author_id, comment, tags, created_at)
    values (cafe_id, a, '[STG-P2] グループ限定', array['#勉強できる'], now() - interval '1 minute')
    returning id into group_post;
  insert into public.posts (spot_id, author_id, comment, tags, created_at)
    values (cafe_id, a, '[STG-P2] 自分のみ', array['#神コスパ'], now())
    returning id into private_post;

  insert into public.post_audiences (post_id, share_friends, group_ids) values
    (friends_post, true,  '{}'::uuid[]),
    (group_post,   false, array[team_id]),
    (private_post, false, '{}'::uuid[]);
  insert into public.post_companions (post_id, user_id) values (friends_post,b), (group_post,c);

  -- 友達間の一致（A・B）と、同じグループのみに所属するCの保存状態を比較する。
  insert into public.wants (spot_id, user_id, status) values
    (cafe_id,a,'want'), (cafe_id,b,'want'), (cafe_id,c,'want');
end;
$seed$;
commit;
