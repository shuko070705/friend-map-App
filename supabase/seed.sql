-- アプリでログイン → グループ作成 をしたあとに実行してください。
-- 最新のグループに、ミネソタ大学周辺のダミースポット5件を入れます（作成者＝グループ作成者）。
do $$
declare gid uuid; uid uuid; sid uuid;
begin
  select id, created_by into gid, uid from groups order by created_at desc limit 1;
  if gid is null then raise exception 'まずアプリでグループを作ってください'; end if;

  insert into spots (group_id, name, lat, lng, genre, scenes, budget_max, created_by)
  values (gid, 'Noodle Lab', 44.9797, -93.2352, 'ramen', '{lunch}', 12, uid) returning id into sid;
  insert into posts (spot_id, author_id, comment, tags)
  values (sid, uid, '麺大盛り無料。授業の合間に毎週行ってる', '{"#神コスパ","#リピ確定"}');

  insert into spots (group_id, name, lat, lng, genre, scenes, budget_max, created_by)
  values (gid, 'Basement Taproom', 44.9731, -93.2355, 'izakaya', '{drink}', 25, uid) returning id into sid;
  insert into posts (spot_id, author_id, comment, tags)
  values (sid, uid, '広めのテーブル席。8人で入れた', '{"#2次会向き","#21歳以上"}');

  insert into spots (group_id, name, lat, lng, genre, scenes, budget_max, created_by)
  values (gid, 'Corner Roast', 44.9788, -93.2368, 'cafe', '{cafe}', 8, uid) returning id into sid;
  insert into posts (spot_id, author_id, comment, tags)
  values (sid, uid, 'コンセント多め、長居しやすい', '{"#勉強できる","#デート向き"}');

  insert into spots (group_id, name, lat, lng, genre, scenes, budget_max, created_by)
  values (gid, 'Rice Bowl Co.', 44.9741, -93.2338, 'don', '{lunch}', 9, uid) returning id into sid;
  insert into posts (spot_id, author_id, comment, tags)
  values (sid, uid, '$9でごはん大盛り。安い', '{"#神コスパ"}');

  insert into spots (group_id, name, lat, lng, genre, scenes, budget_max, created_by)
  values (gid, 'Boba Garden', 44.9772, -93.2330, 'sweets', '{cafe}', 7, uid) returning id into sid;
  insert into posts (spot_id, author_id, comment, tags)
  values (sid, uid, 'ミルクティーがおいしい', '{"#デート向き","#神コスパ"}');
end $$;
