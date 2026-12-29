// npm run test:phase2 でメモリ内のDBだけを使用する。
import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'

const db = new PGlite()
const sql = name => readFileSync('supabase/' + name + '.sql', 'utf8')
const one = async (q, args = []) => Object.values((await db.query(q, args)).rows[0])[0]
const exec = q => db.exec(q)
const id = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
const [a,b,c,d,e,f] = [1,2,3,4,5,6].map(id)
const as = async who => {
  await exec('reset role')
  await one("select set_config('test.uid',$1,false)", [who || ''])
  if (who !== 'db') await exec(who ? 'set role authenticated' : 'set role anon')
}
const op = name => one("select set_config('test.op',$1,false)", [name])
const denied = async (q, args = [], why = /permission denied|row-level security|invalid |transfer first/) =>
  assert.rejects(() => db.query(q, args), why, q)
const settings = () => one('select public.network_settings()')
const openCode = who => one('select friend_code from profiles where id=$1',[who])
const send = code => one('select add_friend($1)', [code])
const join = code => one('select join_group($1)', [code])
const decide = (rid, action) => one('select respond_request($1,$2)', [rid,action])
const group = (gid, action, user=null) => one('select manage_group($1,$2,$3)',[gid,action,user])
const tick = async who => {
  await as('db')
  await exec("update tomo_private.attempts set last_try=last_try-interval '6 seconds'")
  await as(who)
}

async function test() {
  // Supabase の auth.uid()、Storage テーブル、操作名を代替。権限判定とトランザクションは PostgreSQL。
  await exec(`
    create role anon; create role authenticated;
    create schema auth; create schema storage;
    create table auth.users(id uuid primary key,email text);
    create table auth.sessions(id uuid primary key,user_id uuid,not_after timestamptz);
    create function auth.jwt() returns jsonb language sql stable as $$
      select jsonb_build_object('session_id',coalesce(nullif(current_setting('test.sid',true),''),
        nullif(current_setting('test.uid',true),'')))
    $$;
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('test.uid',true),'')::uuid
    $$;
    create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
    create table storage.objects(bucket_id text,name text,owner_id text,primary key(bucket_id,name));
    alter table storage.objects enable row level security;
    create function storage.foldername(text) returns text[] language sql as $$ select string_to_array($1,'/') $$;
    create function storage.allow_any_operation(text[]) returns boolean language sql stable as $$
      select current_setting('test.op',true)=any($1)
    $$;
    grant usage on schema public,auth,storage to anon,authenticated;
    grant select,insert,update,delete on storage.objects to anon,authenticated;
    alter default privileges in schema public grant all on tables to anon,authenticated;
    alter default privileges in schema public grant execute on functions to anon,authenticated;
  `)
  for (const name of ['schema','step4','friends','repair_friends','accounts_step1','profile_photos_and_sharing']) {
    await exec(sql(name))
  }
  const home=id(101), second=id(102), spot=id(103), post=id(104), orphan=id(105)
  await exec(`
    insert into auth.users(id) values ('${a}'),('${b}'),('${c}'),('${d}'),('${e}'),('${f}');
    insert into friendships(user_id,friend_id) values ('${a}','${b}'),('${b}','${a}');
    insert into groups(id,name,created_by) values ('${home}','A','${a}'),('${second}','B','${a}');
    insert into group_members(group_id,user_id) values
      ('${home}','${a}'),('${home}','${c}'),('${second}','${a}'),('${second}','${d}');
    insert into spots(id,name,lat,lng,genre,created_by) values ('${spot}','Cafe',45,-93,'cafe','${a}');
    insert into posts(id,spot_id,author_id,comment) values
      ('${post}','${spot}','${a}','old'),('${orphan}','${spot}','${a}','missing');
    insert into post_audiences values ('${post}',false,array['${home}']::uuid[]);
  `)
  const legacy = await openCode(a)
  await exec(sql('phase2_privacy'))
  await exec("insert into auth.sessions(id,user_id) select id,id from auth.users")
  await exec(sql('phase2_photo_access'))
  await exec(sql('phase2_photo_access'))
  assert.equal(await one("select count(*)::int from storage.buckets where not public and allowed_mime_types=array['image/jpeg'] and file_size_limit=case id when 'photos' then 5242880 else 524288 end"),2)
  console.log('PASS private buckets, upload limits and repeatable photo migration')
  await exec(sql('search_quota'))
  await exec(sql('phase3_photo_quota'))
  await exec(sql('post_food_filters'))
  assert.equal(await one('select count(*)::int from posts where cuisines = \'{}\' and food_tags = \'{}\''), 2)
  assert.notEqual(legacy,await openCode(a))
  assert.equal(await one('select count(*)::int from group_members'),4)
  assert.equal(await one('select count(*)::int from friendships'),2)
  assert.deepEqual(await one('select group_ids from post_audiences'),[home])
  console.log('PASS migration & retained legacy records')
  for (const name of ['repair_friends','accounts_step1','profile_photos_and_sharing']) {
    await assert.rejects(exec(sql(name)), /cannot change return type/)
    await exec('rollback')
    assert.equal(await one("select has_column_privilege('authenticated','profiles','friend_code','select')"),false)
  }
  console.log('PASS legacy replay blocked')
  await assert.rejects(exec(sql('phase2_privacy')),/already exists/)
  await exec('rollback')
  // 旧SQLの一部が誤って OR 条件で追加されても上限は維持される。
  await exec(`
    create policy legacy_read on posts for select to authenticated using(true);
    create policy legacy_read on post_companions for select to authenticated using(true);
    create policy legacy_read on post_audiences for select to authenticated using(true);
    create policy legacy_read on storage.objects for select to anon, authenticated using(true);
    insert into auth.users(id,email) values ('${id(7)}','person@example.invalid');
  `)
  assert.equal(await one('select name from profiles where id=$1',[id(7)]),'ともだち')

  const codeA=await openCode(a)
  const codeE=await openCode(e)
  await as(null)
  for (const table of ['profiles','posts','post_audiences','post_companions','groups','group_members','spots','friendships','wants']) {
    await denied('select * from '+table)
  }
  for (const q of ["network_settings()","add_friend('x')","join_group('x')","renew_friend_code()",
    "respond_request(null,'approve')","create_group('x')","remove_friend(null)","manage_group(null,'leave',null)",
    "save_post(null,null,null,'','{}',null,'{}',false,'{}')"]) await denied('select '+q)
  await as(a)
  for (const q of ['select friend_code from profiles','select invite_code from groups','select created_by from spots',
      'select * from tomo_private.requests','select post_visible(null)','select is_friend(null)',
      'select save_post(null,null,null,null,null,null,null)','update profiles set friend_code=null',
      'insert into posts default values','insert into spots default values','insert into friendships default values',
      'update posts set comment=null','update post_audiences set share_friends=true',
      'insert into post_companions default values','delete from group_members']) await denied(q)
  assert.equal((await settings()).code,codeA)
  assert.equal((await settings()).groups[0].invite,null)
  assert.equal((await db.query('update profiles set name=$1 where id=$2 returning id',['x',b])).rows.length,0)
  await denied('update profiles set avatar_path=$1 where id=$2',[a+'/'+id(400)+'.jpg',a])
  await denied('update profiles set name=$1 where id=$2',[' '.repeat(20),a])
  await db.query('update profiles set name=$1 where id=$2',['あおい',a])
  console.log('PASS anonymous, code secrecy, profile ownership & direct write restrictions')

  const place={name:'店',lat:44.97,lng:-93.2,genre:'cafe',scene:'cafe',budget:10}
  const saveSQL='select save_post($1,$2,$3,$4,$5,$6,$7,$8,$9)'
  const args=({pid=null,sid=spot,data=null,text='memo',tags=['#リピ確定'],path=null,mates=[],friends=false,groups=[]}={})=>
    [pid,sid,data,text,tags,path,mates,friends,groups]
  const save = opts=>one(saveSQL,args(opts))
  const foodSQL = 'select save_post_food($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)'
  const foodArgs = [...args({friends:true}), ['Chinese','Korean'], ['Healthy','Vegan']]
  await as(null)
  await denied(foodSQL,foodArgs)
  await as(a)
  await denied('update posts set food_tags=\'{}\'')
  for (const [cuisines, tags] of [[['Unknown'],[]],[['Thai','Thai'],[]],[[],['Certified']],[[],[null]]]) {
    await denied(foodSQL,[...args(),cuisines,tags])
  }
  await denied(foodSQL,[...args({groups:[orphan]}),[],[]])
  const foodPost = (await one(foodSQL,foodArgs)).post_id
  const readFood = () => one('select jsonb_agg(jsonb_build_array(cuisines,food_tags)) from posts where id=$1',[foodPost])
  await as(b)
  assert.deepEqual(await readFood(),[[['Chinese','Korean'],['Healthy','Vegan']]])
  await denied(foodSQL,[...args({pid:foodPost}),[],[]])
  await as(c)
  assert.equal(await readFood(),null)
  await as(a)
  await one(foodSQL,[...args({pid:foodPost}),['Thai'],[]])
  await save({pid:foodPost})
  assert.deepEqual(await readFood(),[[['Thai'],[]]])
  await as(b)
  assert.equal(await readFood(),null)
  await as(a)
  await db.query('delete from posts where id=$1',[foodPost])
  console.log('PASS food fields, legacy edit, audience changes & rejected writes')
  const path = n => a+'/'+id(n)+'.jpg'
  const upload = async (bucket,file,owner) => {
    await op('object.upload')
    await db.query('insert into storage.objects values($1,$2,$3)',[bucket,file,owner])
  }
  await upload('profile-photos',path(500),a)
  await db.query('update profiles set avatar_path=$1 where id=$2',[path(500),a])
  const audiences = [
    {}, {friends:true,mates:[b]}, {groups:[home],mates:[c]}, {groups:[second],mates:[d]},
    {groups:[home,second],friends:true,mates:[b,c,d]}
  ]
  for (const [index,visibility] of audiences.entries()) {
    await upload('photos',path(510+index),a)
    await save({...visibility,path:path(510+index),text:'p'+index})
  }
  // 手動登録も外部IDなしで既存RPCを通し、本人限定の投稿に写真と分類を保存する。
  await upload('photos',path(516),a)
  const created=await one(foodSQL,[...args({sid:null,data:place,path:path(516)}),['Japanese'],['Healthy']])
  assert.deepEqual((await db.query('select name,lat,lng from spots where id=$1',[created.spot_id])).rows,
    [{name:place.name,lat:place.lat,lng:place.lng}])
  const seen = async q => (await db.query(q)).rows.map(row=>row.val).sort()
  const checkView=async (who,expected,avatar)=>{
    await as(who)
    await op('object.get_authenticated')
    assert.deepEqual(await seen("select comment as val from posts where comment like 'p%'"), expected.map(i=>'p'+i))
    assert.equal(await one('select count(*)::int from storage.objects'),0)
    for (const i of audiences.keys()) {
      assert.equal(await one("select can_read_photo('photos',$1)",[path(510+i)]),expected.includes(i))
    }
    assert.equal(await one("select can_read_photo('profile-photos',$1)",[path(500)]),avatar)
    assert.equal(await one('select count(*)::int from post_companions'),expected.reduce((n,i)=>n+(audiences[i].mates?.length??0),0))
    assert.equal(await one('select count(*)::int from post_audiences'), who===a?7:0)
    assert.equal(await one('select count(*)::int from spots where id=$1',[created.spot_id]), +(who===a))
    assert.deepEqual((await db.query('select cuisines,food_tags from posts where id=$1',[created.post_id])).rows,
      who===a ? [{cuisines:['Japanese'],food_tags:['Healthy']}] : [])
    assert.equal(await one("select can_read_photo('photos',$1)",[path(516)]),who===a)
    assert.equal(await one("select count(*)::int from posts where comment='missing'"), +(who===a))
    assert.equal(await one("select count(*)::int from posts where comment='old'"), +expected.includes(2))
    await op('object.sign')
    assert.equal(await one('select count(*)::int from storage.objects'),0)
  }
  await checkView(a,[0,1,2,3,4],true)
  await checkView(b,[1,4],true)
  await checkView(c,[2,4],true)
  assert.equal((await settings()).groups[0].invite,null)
  await checkView(d,[3,4],true)
  await checkView(e,[],false)
  await denied('select * from tomo_private.photo_usage')
  await as('db')
  // 同一アカウントの別端末。ログイン状態の見た目が残っても失効したセッションでは読めない。
  const desktop = id(850)
  await db.query('insert into auth.sessions(id,user_id) values ($1,$2)',[desktop,a])
  await as(a)
  await one("select set_config('test.sid',$1,false)",[desktop])
  const bothPhotos = async allowed => {
    assert.equal(await one("select can_read_photo('photos',$1)",[path(510)]),allowed)
    assert.equal(await one("select can_read_photo('profile-photos',$1)",[path(500)]),allowed)
  }
  await bothPhotos(true)
  await as('db')
  await db.query('delete from auth.sessions where id=$1',[desktop])
  await as(a)
  assert.equal(await one('select count(*)::int from posts where photo_path=$1',[path(510)]),1)
  await bothPhotos(false)
  await one("select set_config('test.sid','',false)")
  await bothPhotos(true)
  console.log('PASS same user, independent active and revoked photo sessions')
  await as('db')
  assert.equal(await one('select count(*)::int from tomo_private.photo_usage where actor=$1',[e]),0)
  await db.query("update tomo_private.photo_usage set hits=299 where actor=$1 and kind='read'",[b])
  await as(b)
  assert.equal(await one("select can_read_photo('photos',$1)",[path(511)]),true)
  await assert.rejects(one("select can_read_photo('profile-photos',$1)",[path(500)]),{code:'PT429'})
  assert.equal(await one("select can_read_photo('photos',$1)",[path(510)]),false)
  await as('db')
  await db.query("update tomo_private.photo_usage set started=now()-interval '11 minutes' where actor=$1",[b])
  await as(b)
  assert.equal(await one("select can_read_photo('photos',$1)",[path(511)]),true)
  await as('db')
  await db.query("update tomo_private.photo_usage set hits=14 where actor=$1 and kind='upload'",[a])
  await as(a)
  await upload('photos',path(791),a)
  await assert.rejects(upload('profile-photos',path(792),a),/row-level security/)
  await as('db')
  await db.query("update tomo_private.photo_usage set started=now()-interval '61 minutes' where actor=$1",[a])
  await as(a)
  await upload('profile-photos',path(792),a)
  await op('object.delete_many')
  assert.equal((await db.query('delete from storage.objects where name in ($1,$2) returning name',[path(791),path(792)])).rows.length,2)
  console.log('PASS per-user photo limits, cross-bucket accounting and window reset')
  await as('db')
  await db.query("update auth.sessions set not_after=now()-interval '1 hour' where user_id=$1",[b])
  await as(b)
  await assert.rejects(upload('photos',b+'/'+id(793)+'.jpg',b),/row-level security/)
  assert.equal(await one("select can_read_photo('photos',$1)",[path(511)]),false)
  await as('db')
  await db.query("update auth.sessions set not_after=null where user_id=$1",[b])
  await as(null)
  await denied("select can_read_photo('photos',$1)",[path(511)])
  console.log('PASS storage closed, anonymous and expired sessions rejected')
  await op('object.get_authenticated')
  assert.equal(await one('select count(*)::int from storage.objects'),0)
  await as(e)
  await denied(saveSQL,args())
  await denied('insert into wants(spot_id,user_id,status) values($1,$2,$3)',[spot,e,'want'])
  await as(b)
  await denied(saveSQL,args({pid:post}))
  assert.equal((await db.query('delete from posts returning id')).rows.length,0)
  await op('object.delete_many')
  assert.equal((await db.query('delete from storage.objects returning name')).rows.length,0)
  await op('object.upload')
  await denied('insert into storage.objects values($1,$2,$3)',['photos',path(590),b])
  await upload('photos',b+'/'+id(519)+'.jpg',b)
  await as(a)
  await op('object.delete_many')
  assert.equal((await db.query('delete from storage.objects returning name')).rows.length,0)
  for (const change of [{text:'x'.repeat(81)},{tags:['bad']},{groups:[home,home]},{groups:[id(888)]},
      {groups:[null]},{friends:null},{mates:[b]},{friends:true,mates:[a]},{friends:true,mates:[c]},
      {groups:[second],mates:[c]},{mates:[null]},{path:b+'/'+id(519)+'.jpg'},{path:path(555)},{path:path(510)}]) {
    await denied(saveSQL,args(change))
  }
  for (const change of [{lat:91},{lng:-181},{budget:3},{genre:'x'},{name:'  '},{name:'店'.repeat(151)},{scene:'drink'},{lat:null},{lng:'45'}]) {
    await denied(saveSQL,args({sid:null,data:{...place,...change}}))
  }
  await db.query(`insert into wants(spot_id,user_id,status) values($1,$2,'want')
     on conflict(spot_id,user_id) do update set status=excluded.status,user_id=excluded.user_id,spot_id=excluded.spot_id`,[spot,a])
  await as(b)
  assert.equal(await one('select count(*)::int from wants'),1)
  await as(c)
  assert.equal(await one('select count(*)::int from wants'),0)
  console.log('PASS same spot, 5 audiences, photos, companions, owner-only sharing, wants & invalid inputs')

  await as(a)
  assert.equal(await send(codeA),'self')
  assert.equal(await send(codeE),'limited')
  await tick(a)
  assert.equal(await send(codeE),'sent')
  const rid=(await settings()).requests[0].id
  await tick(a)
  assert.equal(await send(codeE),'pending_or_recent')
  await denied("select respond_request($1,'approve')",[rid])
  await as(f)
  assert.equal((await settings()).requests.length,0)
  await denied("select respond_request($1,'reject')",[rid])
  await as(e)
  assert.equal(await send(codeA),'pending_or_recent')
  assert.equal((await settings()).requests[0].person,'あおい')
  await denied("select respond_request($1,'cancel')",[rid])
  await decide(rid,'reject')
  await checkView(e,[],false)
  await tick(a)
  assert.equal(await send(codeE),'pending_or_recent')
  await as('db')
  await exec("update tomo_private.requests set closed_at=now()-interval '25 hours'")
  await tick(e)
  assert.equal(await send(codeA),'sent')
  await decide((await settings()).requests[0].id,'cancel')
  assert.equal((await settings()).requests.length,0)
  await as('db')
  await exec("update tomo_private.requests set closed_at=now()-interval '25 hours'")
  await tick(e)
  assert.equal(await send(codeA),'sent')
  await checkView(e,[],false)
  await as(a)
  const accepted=(await settings()).requests[0].id
  await decide(accepted,'approve')
  await denied("select respond_request($1,'approve')",[accepted])
  assert.equal(await one('select count(*)::int from friendships'),2)
  await checkView(e,[1,4],true)
  assert.equal(await one('select count(*)::int from friendships'),1)
  await one('select remove_friend($1)',[a])
  await checkView(e,[],false)
  await as(a)
  assert.equal(await one('select count(*)::int from friendships'),1)
  await one('select renew_friend_code()')
  assert.notEqual((await settings()).code,codeA)
  await as(f)
  assert.equal(await send(codeA),'invalid')
  for(let i=0;i<9;i++) { await tick(f); assert.equal(await send('bad'),'invalid') }
  await tick(f)
  assert.equal(await join('bad'),'limited')
  console.log('PASS friend approval, duplicate, self, refusal, withdrawal, removal, regeneration and throttling')

  await as(a)
  await group(home,'renew')
  const oldInvite=(await settings()).groups[0].invite
  await tick(b)
  assert.equal(await join(oldInvite),'sent')
  await as(a)
  await decide((await settings()).requests[0].id,'reject')
  await tick(b)
  assert.equal(await join(oldInvite),'pending_or_recent')
  assert.equal((await settings()).groups.length,0)
  await tick(d)
  assert.equal(await join(oldInvite),'sent')
  await decide((await settings()).requests[0].id,'cancel')
  assert.equal((await settings()).requests.length,0)
  await as(c)
  assert.equal((await settings()).groups[0].invite,null)
  await denied("select manage_group($1,'renew',null)",[home])
  await denied("select manage_group($1,'remove',$2)",[home,a])
  await tick(e)
  assert.equal(await join(oldInvite),'sent')
  const app=(await settings()).requests[0].id
  await as(c)
  await denied("select respond_request($1,'approve')",[app])
  await as(a)
  await group(home,'revoke')
  await denied("select respond_request($1,'approve')",[app])
  await tick(e)
  assert.equal(await join(oldInvite),'invalid')
  await as(a)
  await group(home,'renew')
  const exp=(await settings()).groups[0].invite
  await tick(e)
  assert.equal(await join(exp),'sent')
  const expired=(await settings()).requests[0].id
  await as('db')
  await db.query("update groups set invite_expires_at=now()-interval '1 day' where id=$1",[home])
  await as(a)
  await denied("select respond_request($1,'approve')",[expired])
  await tick(e)
  assert.equal(await join(exp),'invalid')
  await as(a)
  await group(home,'renew')
  const valid=(await settings()).groups[0].invite
  await tick(e)
  assert.equal(await join(exp),'invalid')
  await tick(e)
  assert.equal(await join(valid),'sent')
  await tick(e)
  assert.equal(await join(valid),'pending_or_recent')
  await checkView(e,[],false)
  await as(a)
  await decide((await settings()).requests[0].id,'approve')
  await checkView(e,[2,4],true)
  await group(home,'leave')
  await checkView(e,[],false)
  await as(a)
  await group(home,'remove',c)
  await checkView(c,[],false)
  await denied(saveSQL,args({groups:[home]}))
  await as(a)
  await denied("select manage_group($1,'leave',null)",[second])
  await group(second,'transfer',d)
  await denied("select manage_group($1,'remove',$2)",[second,d])
  await group(second,'leave')
  assert.deepEqual(await one('select group_ids from post_audiences a join posts p on a.post_id=p.id where p.comment=$1',['p4']),[home])
  await checkView(d,[],false)
  const fresh=await one("select create_group('新規')")
  assert.equal((await settings()).groups.find(g=>g.id===fresh).admin,true)
  await group(fresh,'leave')
  assert.deepEqual((await settings()).groups.map(g=>g.id),[second])
  console.log('PASS invite renewal/revocation/expiry, admin approval, leaving, removal & transfer')

  await as(a)
  await exec(`update profiles set avatar_path=null where id='${a}'`)
  await op('object.delete_many')
  assert.equal((await db.query("delete from storage.objects where bucket_id='profile-photos' returning name")).rows.length,1)
  await save({sid:created.spot_id,pid:created.post_id,friends:true,mates:[b],text:'edited'})
  await as(b)
  assert.equal(await one("select count(*)::int from posts where comment='edited'"),1)
  await as(a)
  await save({sid:created.spot_id,pid:created.post_id,text:'private'})
  assert.equal(await one('select count(*)::int from post_companions where post_id=$1',[created.post_id]),0)
  await as(b)
  assert.equal(await one("select count(*)::int from posts where comment='private'"),0)
  await as(a)
  assert.equal((await db.query('delete from posts where id=$1 returning photo_path',[created.post_id])).rows.length,1)
  await op('object.delete_many')
  await as(b)
  assert.equal((await db.query('delete from storage.objects returning name')).rows.length,1)
  console.log('PASS edit, narrowing audience, removing tags, delete own post & unused photo')
}

try {
  await test()
} catch (error) {
  console.error(error.message, error.code, error.where || error.stack?.split('\n').slice(1,5))
  if (error.position) console.error(error.query?.slice(Math.max(0,Number(error.position)-75),Number(error.position)+90))
  process.exitCode=1
} finally {
  await db.close()
}
