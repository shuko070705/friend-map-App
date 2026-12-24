import { check, forbidden, friends, labels, ok, same, settings, test, hasFailures } from './support.mjs'

export async function inspect(users) {
  const {A,B,C,D,E}=users
  let cafe, team
  const ready=await test('fixture.cafe-and-ACD',async()=>{
    cafe=await ok(A.db.from('spots').select('id').eq('name','[STG-P2] Campus Cafe').single())
    team=await ok(A.db.from('groups').select('id').eq('name','[STG-P2] ACD').single())
  })
  for(const u of Object.values(users)){
    await test('profile.'+u.label,async()=>{
      const me=await ok(u.db.from('profiles').select('id,name,face,color,avatar_path').eq('id',u.id).single())
      check(me.id===u.id)
      const net=await settings(u)
      check(/^[0-9a-f]{16}$/.test(net.code) && net.suffix===u.id.slice(-6))
      check(net.groups.every(g=>g.admin || (g.invite===null && !g.members.length)))
    })
  }
  await test('privacy.friend_code',()=>forbidden(B.db.from('profiles').select('friend_code').eq('id',A.id)))
  await test('privacy.invite_code',()=>forbidden(C.db.from('groups').select('invite_code').limit(1)))
  await test('privacy.unrelated-profile',async()=>{
    check(!(await ok(E.db.from('profiles').select('id,avatar_path').eq('id',A.id))).length)
  })
  if (!ready) return
  await test('fixture.friendship',async()=>{
    check((await friends(A)).includes(B.id) && (await friends(B)).includes(A.id))
  })
  await test('fixture.membership',async()=>{
    const members=await ok(A.db.from('group_members').select('user_id').eq('group_id',team.id))
    same(members.map(m=>m.user_id),[A.id,C.id,D.id])
    check((await settings(A)).groups.some(g=>g.id===team.id && g.admin))
  })
  await test('fixture.unrelated',async()=>{
    check((await friends(E)).length===0 && (await settings(E)).groups.length===0)
  })
  const titles=['友達全員','グループ限定','自分のみ'].map(t=>'[STG-P2] '+t)
  const scopes={A:[0,1,2], B:[0], C:[1], D:[1], E:[]}
  const wishes={A:[A,B],B:[A,B],C:[C],D:[],E:[]}
  const posts=await ok(A.db.from('posts').select('id,comment').eq('spot_id',cafe.id).eq('author_id',A.id).in('comment',titles))
  const ids=posts.map(p=>p.id)
  for(const label of labels) {
    const {db}=users[label]
    await test('read.posts.'+label,async()=>{
      const rows=await ok(db.from('posts').select('comment').in('id',ids))
      same(rows.map(r=>r.comment),scopes[label].map(i=>titles[i]))
    })
    await test('read.companions.'+label,async()=>{
      const rows=await ok(db.from('post_companions').select('post_id,user_id').in('post_id',ids))
      const actual=rows.map(r=>posts.find(p=>p.id===r.post_id)?.comment+r.user_id)
      same(actual,scopes[label].filter(i=>i<2).map(i=>titles[i]+[B,C][i].id))
    })
    await test('read.audiences.'+label,async()=>{
      const rows=await ok(db.from('post_audiences').select('post_id,share_friends,group_ids').in('post_id',ids))
      check(rows.length===(label==='A'?3:0))
      for(const r of rows){
        const i=titles.indexOf(posts.find(p=>p.id===r.post_id)?.comment)
        check(r.share_friends===(i===0))
        same(r.group_ids,i===1?[team.id]:[])
      }
    })
    await test('read.wishlist.'+label,async()=>{
      const rows=await ok(db.from('wants').select('user_id,status').eq('spot_id',cafe.id).eq('status','want'))
      same(rows.map(r=>r.user_id),wishes[label].map(u=>u.id))
    })
    await test('read.map.'+label,async()=>{
      const rows=await ok(db.from('spots').select('id,name,lat,lng,genre,scenes,budget_max,posts(id,author_id,comment,tags,photo_path,created_at,post_companions(user_id)),wants(user_id,status)').eq('id',cafe.id))
      check(rows.length===(label==='E'?0:1))
      same(rows.flatMap(s=>s.posts).filter(p=>ids.includes(p.id)).map(p=>p.comment),scopes[label].map(i=>titles[i]))
    })
  }
  return {sid:cafe.id,gid:team.id,safe:!hasFailures()}
}

export async function verifyCleanup({A,B,C,D,E},seed) {
  await test('after.no-test-posts',async()=>{
    const rows=await ok(A.db.from('posts').select('id').eq('spot_id',seed.sid).eq('author_id',A.id).like('comment','[E2E] %'))
    check(!rows.length)
  })
  await test('after.avatar-cleared',async()=>{
    check((await ok(A.db.from('profiles').select('avatar_path').eq('id',A.id).single())).avatar_path===null)
  })
  await test('after.admin-alone-inactive-invite',async()=>{
    const net=await settings(A)
    const groups=net.groups.filter(g=>g.name==='[TOMO-P2-TEST] integration')
    check(groups.length===1 && groups[0].admin && !groups[0].invite && !groups[0].expires)
    same(groups[0].members,[A.id])
    check(!net.requests.some(r=>r.groupId===groups[0].id))
  })
  await test('after.no-active-test-requests',async()=>{
    for (const [sender,recipient] of [[E,A],[E,B],[E,D],[C,B],[B,D],[C,E]]) {
      const {requests}=await settings(sender)
      check(!requests.some(r=>!r.groupId && r.suffix===recipient.id.slice(-6)))
    }
  })
}
