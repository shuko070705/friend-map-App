import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { check, client, forbidden, friends, logout, ok, refused, same, settings, skip, test, publicConfig, staging, transport } from './support.mjs'
import { jpeg } from './browser.mjs'
import { fileRead, photoRequest, registerFixture } from './photos.mjs'
import { photoUploadOptions } from '../../lib/image.ts'

const name = '[TOMO-P2-TEST] integration'
const storage = (u,bucket) => u.db.storage.from(bucket)
const removeFile = async (u,bucket,path) => {
  const removed=await ok(storage(u,bucket).remove([path]))
  check(removed.length===1 && removed[0].name===path,'file cleanup not confirmed')
}
const pathFor = u => u.id+'/'+randomUUID()+'.jpg'
async function upload(u,bucket,path,body) {
  const item=await ok(storage(u,bucket).upload(path,body,photoUploadOptions))
  check(item.path===path)
  registerFixture(bucket,path,body)
}

// Isolated live check for the final hop. No synthetic response, changes to
// friendships, or replay of the full write suite. Only use fresh file names.
export async function deliveryChecks({A,B},verifyClean) {
  const bytes=await jpeg()
  const cafe=await ok(A.db.from('spots').select('id').eq('name','[STG-P2] Campus Cafe').single())
  check((await friends(A)).includes(B.id) && (await friends(B)).includes(A.id),'fixture mismatch')
  for(const bucket of ['photos','profile-photos']) {
    const success=await test('live-delivery.'+bucket,async()=>{
      const path=pathFor(A)
      const profile=bucket==='profile-photos'
      const profiles=()=>A.db.from('profiles')
      if(profile && (await ok(profiles().select('avatar_path').eq('id',A.id).single())).avatar_path!==null)
        skip('existing avatar protected')
      let postId,attached=false
      await upload(A,bucket,path,bytes)
      try {
        if(profile) {
          await ok(profiles().update({avatar_path:path}).eq('id',A.id).is('avatar_path',null).select('id').single())
          attached=true
        } else {
          const post=await ok(A.db.rpc('save_post',{
            p_post_id:null,p_spot_id:cafe.id,p_new_spot:null,p_comment:'[E2E] '+randomUUID(),
            p_tags:[],p_photo_path:path,p_companions:[],p_share_friends:true,p_group_ids:[]
          }))
          postId=post.post_id
          check(postId && post.spot_id===cafe.id)
        }
        check(await ok(B.db.rpc('can_read_photo',{p_bucket:bucket,p_path:path}))===true,'viewer denied')
        const res=await photoRequest(B,bucket,path,'POST',true)
        check(res.status===200,'photo server HTTP '+res.status)
        check(res.headers.get('content-type')==='image/jpeg' &&
          Buffer.from(await res.arrayBuffer()).equals(bytes),'image mismatch')
      } finally {
        try {
          if(attached) await ok(profiles().update({avatar_path:null}).eq('id',A.id).eq('avatar_path',path).select('id').single())
          if(postId) await ok(A.db.from('posts').delete().eq('author_id',A.id).eq('id',postId).eq('photo_path',path).select('id').single())
        } finally {
          await removeFile(A,bucket,path)
        }
        if(verifyClean) {
          const linked=profile
            ? profiles().select('id').eq('id',A.id).eq('avatar_path',path)
            : A.db.from('posts').select('id').eq('author_id',A.id).eq('photo_path',path)
          check(!(await ok(linked)).length,'photo link remained')
        }
      }
    })
    if(!success && bucket==='photos') {
      await test('live-delivery.profile-photos',()=>skip('post delivery failed'))
      break
    }
  }
}
async function storageLimits(A,bytes) {
  for (const [bucket,limit] of [['photos',5242880],['profile-photos',524288]]) {
    for (const size of [false,true]) {
      await test(bucket+(size?'.max-size':'.unsupported-mime'),async()=>{
        const path=pathFor(A)
        const body=size?Buffer.concat([bytes,Buffer.alloc(limit+1-bytes.length)]):Buffer.from('invalid')
        const {error}=await storage(A,bucket).upload(path,body,{contentType:size?'image/jpeg':'text/plain',upsert:false})
        if (!error) {
          await removeFile(A,bucket,path)
          check(false,'bucket accepted invalid upload')
        }
        check((size?[413]:[400,415]).includes(Number(error.statusCode ?? error.status)) &&
          (size?/size|too large|payload/i:/mime|type|format/i).test(error.message),'wrong rejection reason')
      })
    }
  }
}
async function avatar({A,B,C,E},bytes) {
  const bucket='profile-photos'
  const path=pathFor(A)
  const profiles=()=>A.db.from('profiles')
  const current=await ok(profiles().select('avatar_path').eq('id',A.id).single())
  if(current.avatar_path!==null) skip('existing avatar protected')
  await upload(A,bucket,path,bytes)
  try {
    await ok(profiles().update({avatar_path:path}).eq('id',A.id).is('avatar_path',null).select('id').single())
    for(const u of [A,B,C,E]) {
      await test('avatar.read.'+u.label,()=>fileRead(u,bucket,path,u!==E))
    }
    await test('avatar.anonymous-denied',()=>fileRead({db:client()},bucket,path,false))
    await test('avatar.no-cross-account-update',async()=>{
      const rows=await ok(B.db.from('profiles').update({avatar_path:null}).eq('id',A.id).eq('avatar_path',path).select('id'))
      check(!rows.length)
    })
  } finally {
    await test('avatar.restore',async()=>{
      await ok(profiles().update({avatar_path:null}).eq('id',A.id).eq('avatar_path',path).select('id').single())
      await fileRead(B,bucket,path,false)
    })
    await test('avatar.delete',async()=>{
      await removeFile(A,bucket,path)
      await fileRead(A,bucket,path,false)
    })
  }
}
async function wishlist({A,D},sid) {
  const row={spot_id:sid,user_id:D.id,status:'want'}
  const query=u=>u.db.from('wants').select('user_id').eq('user_id',D.id).eq('spot_id',sid)
  if((await ok(query(D))).length) skip('existing wish protected')
  await ok(D.db.from('wants').insert(row))
  try {
    check((await ok(query(D))).length===1 && (await ok(query(A))).length===0)
  } finally {
    await test('wishlist.delete-own',async()=>{
      const rows=await ok(D.db.from('wants').delete().eq('user_id',D.id).eq('spot_id',sid).eq('status','want').select('user_id'))
      check(rows.length===1)
    })
  }
}
async function postVisible(u,pid,allowed) {
  const rows=await ok(u.db.from('posts').select('id').eq('id',pid))
  check(rows.length===Number(allowed),'unexpected post visibility')
}
async function postTests(users,seed,bytes,network,repeat,openViewer,checkPin) {
  const {A,B,C,D,E}=users
  const path=pathFor(A)
  const uploaded=await test('photos.upload',()=>upload(A,'photos',path,bytes))
  const args={
    p_post_id:null,p_spot_id:seed.sid,p_new_spot:null,p_comment:'[E2E] '+randomUUID(),
    p_tags:['#リピ確定'],p_photo_path:uploaded?path:null,p_companions:[],p_share_friends:false,p_group_ids:[]
  }
  const save=(patch,u=A)=>u.db.rpc('save_post',{...args,...patch})
  try {
    const created=await ok(save({}))
    check(created?.post_id && created.spot_id===seed.sid,'unexpected post')
    args.p_post_id=created.post_id
    const pid=created.post_id
    await test('post.private',async()=>{
      for(const u of [A,B,C,D,E]) await postVisible(u,pid,u===A)
    })
    if(uploaded) {
      await test('photos.anonymous-rpc',()=>forbidden(client().rpc('can_read_photo',{
        p_bucket:'photos',p_path:path
      }),['42501','PGRST202']))
      await test('photos.no-public-url',async()=>{
        const res=await transport(staging+'/storage/v1/object/public/photos/'+path)
        check([400,401,403,404].includes(res.status) && !res.headers.get('content-type')?.includes('image/'))
      })
      await test('photos.private',async()=>{
        await fileRead(A,'photos',path,true)
        await fileRead(B,'photos',path,false)
        await fileRead({db:client()},'photos',path,false)
      })
      await test('photos.no-signed-url',async()=>{
        const {error}=await storage(A,'photos').createSignedUrl(path,10)
        check(error && [400,403,404].includes(Number(error.statusCode ?? error.status)))
      })
    }
    for (const [key,patch,reason] of [
      ['content',{p_comment:'あ'.repeat(81)},'invalid content'],
      ['tag',{p_tags:['unknown']},'invalid content'],
      ['audience',{p_group_ids:[randomUUID()]},'invalid audience'],
      ['companion',{p_companions:[E.id]},'invalid companions']
    ]) await test('validation.'+key,()=>refused(save(patch),reason))
    await test('post.edit-combined',async()=>{
      await ok(save({p_share_friends:true,p_group_ids:[seed.gid],p_companions:[B.id,C.id],p_comment:args.p_comment+' edit'}))
      const row=await ok(A.db.from('posts').select('comment,post_companions(user_id)').eq('id',pid).single())
      check(row.comment===args.p_comment+' edit')
      same(row.post_companions.map(r=>r.user_id),[B.id,C.id])
      for(const u of [A,B,C,D,E]) await postVisible(u,pid,u!==E)
    })
    await test('post.no-direct-update',()=>forbidden(B.db.from('posts').update({comment:args.p_comment}).eq('id',pid),['42501']))
    await test('post.author-only-rpc',()=>refused(save({},B),'invalid post'))
    await test('post.author-only-delete',async()=>{
      check(!(await ok(B.db.from('posts').delete().eq('id',pid).select('id'))).length)
      await postVisible(A,pid,true)
    })
    if(uploaded) {
      await test('photos.combined',async()=>{
        for(const u of [B,C,E]) await fileRead(u,'photos',path,u!==E)
      })
      await test('photos.logged-out-session',async()=>{
        const viewer=await openViewer()
        const body={p_bucket:'photos',p_path:path}
        let request
        try {
          check(await ok(viewer.db.rpc('can_read_photo',body))===true)
          const session=(await ok(viewer.db.auth.getSession())).session
          request=new Request(staging+'/rest/v1/rpc/can_read_photo',{
            method:'POST',body:JSON.stringify(body),headers:{apikey:publicConfig(),
              'Content-Type':'application/json',Authorization:'Bearer '+session.access_token}
          })
        } finally {
          await logout(viewer)
        }
        const result=await transport(request)
        check(result.status===401 || (result.ok && await result.json()===false),'logged-out session still authorized')
      })
      await test('photos.deny-foreign-delete',async()=>{
        const removed=await ok(storage(B,'photos').remove([path]))
        check(!removed.length)
        await fileRead(A,'photos',path,true)
      })
    }
    if(!repeat) {
      await test('friend.approve',async()=>{
        await request(E,A,'approve',null,async()=>{
          await postVisible(E,pid,true)
          if(uploaded) await fileRead(E,'photos',path,true)
        })
        await postVisible(E,pid,false)
        if(uploaded) await test('photos.after-unfriend',()=>fileRead(E,'photos',path,false))
      })
    }
    await test('post.narrow-access',async()=>{
      let narrowed=false
      const narrow=async()=>{ await ok(save({})); narrowed=true }
      if(uploaded && checkPin) await test('browser.pin-share-revoked',()=>checkPin({path,narrow}))
      if(!narrowed) await narrow()
      for(const u of [B,C]) {
        await postVisible(u,pid,false)
        if(uploaded) await fileRead(u,'photos',path,false)
      }
    })
    if(network) await test('group.lifecycle',()=>network(async (gid)=>{
      await ok(save({p_group_ids:[gid]}))
      return async (u,allowed)=>{
        await postVisible(u,pid,allowed)
        if (uploaded) await fileRead(u,'photos',path,allowed)
      }
    }))
  } finally {
    if(args.p_post_id) await test('post.delete-own',async()=>{
      const rows=await ok(A.db.from('posts').delete().eq('author_id',A.id).eq('id',args.p_post_id).select('id'))
      check(rows.length===1)
      await postVisible(A,args.p_post_id,false)
      if(uploaded) await test('photos.detached-no-owner-access',async()=>{
        check(await ok(A.db.rpc('can_read_photo',{p_bucket:'photos',p_path:path}))===false)
      })
    })
    if(uploaded) await test('photos.delete-unused',async()=>{
      await removeFile(A,'photos',path)
      await fileRead(A,'photos',path,false)
    })
  }
}

// Supabase enforces one application per user every five seconds.
const nextAttempt=new Map()
async function send(u,method,code) {
  await delay(Math.max(0,(nextAttempt.get(u.id)??0)-Date.now()))
  const response=await ok(u.db.rpc(method,{code}))
  nextAttempt.set(u.id,Date.now()+5200)
  return response
}
const respond=(u,id,decision)=>ok(u.db.rpc('respond_request',{request_id:id,decision}))
const manage=(u,gid,action,target=null)=>ok(u.db.rpc('manage_group',{gid,action,target}))
const group=async(u,gid)=>(await settings(u)).groups.find(g=>g.id===gid)
async function request(from,to,decision,gid=null,onAccepted=async()=>{}) {
  const admin=await settings(to)
  const original=await settings(from)
  const matches=r=>gid ? r.groupId===gid : !r.groupId && r.suffix===to.id.slice(-6)
  if(original.requests.some(matches)) skip('pending request protected')
  if(gid) {
    check(!original.groups.some(g=>g.id===gid),'membership exists')
  } else {
    check(!(await friends(from)).includes(to.id) && !(await friends(to)).includes(from.id),'friendship exists')
  }
  const method=gid?'join_group':'add_friend'
  const code=gid?admin.groups.find(g=>g.id===gid)?.invite:admin.code
  check(!!code)
  const response=await send(from,method,code)
  if(response==='pending_or_recent') skip('24h cooldown')
  check(response==='sent',response==='limited'?'rate limit':'request failed')
  let pending
  let accepted=false
  try {
    const created=(await settings(from)).requests.filter(r=>r.outgoing && matches(r))
    check(created.length===1,'unexpected request count')
    pending=created[0].id
    check((await settings(to)).requests.some(r=>r.id===pending && !r.outgoing && r.suffix===from.id.slice(-6)))
    if(gid) check(!await group(from,gid))
    else check(!(await friends(from)).includes(to.id))
    if (!gid && decision==='approve') {
      await test('rate.immediate-second-application',async()=>{
        check(await ok(from.db.rpc(method,{code}))==='limited')
      })
      await test('friend.sender-cannot-approve',()=>refused(from.db.rpc('respond_request',{
        request_id:pending,decision:'approve'
      }),'invalid request'))
    }
    await respond(decision==='cancel'?from:to,pending,decision)
    pending=null
    accepted=decision==='approve'
    if(gid) check(!!await group(from,gid)===accepted)
    else {
      check((await friends(from)).includes(to.id)===accepted)
      check((await friends(to)).includes(from.id)===accepted)
    }
    check(!(await settings(from)).requests.some(matches))
    if(accepted) await onAccepted()
  } finally {
    if(pending) await test('cleanup.cancel-new-request',()=>respond(from,pending,'cancel'))
    if(accepted && !gid) await test('friend.remove',async()=>{
      await ok(from.db.rpc('remove_friend',{target:to.id}))
      check(!(await friends(from)).includes(to.id) && !(await friends(to)).includes(from.id))
    })
    if(accepted && gid && await group(from,gid)) {
      await test('cleanup.remove-new-member',()=>manage(to,gid,'remove',from.id))
    }
  }
}

async function groupTests({A,B,C,D,E},attach,repeat,flags) {
  const initial=await settings(A)
  const found=initial.groups.filter(g=>g.name===name)
  if(found.length) {
    const [g]=found
    check(found.length===1 && g.admin && !g.invite && !initial.requests.some(r=>r.groupId===g.id),'test group in use')
    same(g.members,[A.id])
  }
  // No hard-delete API exists. Reuse one dedicated, admin-only group on future runs.
  const gid=found[0]?.id ?? await ok(A.db.rpc('create_group',{group_name:name}))
  check(gid)
  try {
    if(found.length) await manage(A,gid,'renew')
    const first=await group(A,gid)
    check(first?.admin && first.invite)
    await test('invite.renew-seven-days',async()=>{
      await manage(A,gid,'renew')
      const next=await group(A,gid)
      const remaining=Date.parse(next.expires)-Date.now()
      check(next.invite && first.invite!==next.invite && Math.abs(remaining-7*86400000)<300000)
      check(await send(B,'join_group',first.invite)==='invalid')
    })
    const visible=await attach(gid)
    await test('group.approve-remove',async()=>{
      await visible(E,false)
      await request(E,A,'approve',gid,async()=>{
        await visible(E,true)
        await test('group.member-cannot-renew',()=>refused(E.db.rpc('manage_group',{gid,action:'renew',target:null}),'invalid group'))
        await test('group.admin-cannot-abandon',()=>refused(A.db.rpc('manage_group',{gid,action:'leave',target:null}),'transfer first'))
        await manage(A,gid,'remove',E.id)
        check(!await group(E,gid))
        await visible(E,false)
      })
    })
    await test('group.approve-leave',()=>request(D,A,'approve',gid,async()=>{
      await visible(D,true)
      await manage(D,gid,'leave')
      check(!await group(D,gid))
      await visible(D,false)
    }))
    if(!repeat) {
      await test('group.reject',()=>request(flags.has('--alternate')?D:B,A,'reject',gid))
      await test('group.cancel',()=>request(flags.has('--alternate')?E:C,A,'cancel',gid))
    }
    const code=(await group(A,gid)).invite
    await manage(A,gid,'revoke')
    await test('invite.revoked',async()=>{
      check(code && !(await group(A,gid)).invite && await send(E,'join_group',code)==='invalid')
    })
  } finally {
    await test('cleanup.test-group',async()=>{
      const final=await group(A,gid)
      if(final.invite) await manage(A,gid,'revoke')
      same(final.members,[A.id])
      check(!(await group(A,gid)).invite)
    })
  }
}

export async function writeChecks(users,seed,flags,openViewer,checkPin) {
  const {A,B,C,D,E}=users
  const bytes=await jpeg()
  await storageLimits(A,bytes)
  await test('avatar.upload',()=>avatar(users,bytes))
  const repeat=flags.has('--storage-only')
  if(!repeat) await test('wishlist.create-read',()=>wishlist(users,seed.sid))
  const network=attach=>groupTests(users,attach,repeat,flags)
  await test('post.create',()=>postTests(users,seed,bytes,network,repeat,openViewer,checkPin))
  if(repeat) return
  await test('friend.reject',()=>request(flags.has('--alternate')?B:E,D,'reject'))
  await test('friend.cancel',()=>request(C,flags.has('--alternate')?E:B,'cancel'))
  await test('friend.prevent-self',async()=>{
    check(await send(A,'add_friend',(await settings(A)).code)==='self')
  })
  await test('friend.rotate-isolated-E',async()=>{
    if(!flags.has('--rotate-e')) skip('existing code protected')
    const before=await settings(E)
    check(!before.requests.length && !before.groups.length && !(await friends(E)).length,'E in use')
    await ok(E.db.rpc('renew_friend_code'))
    const code=(await settings(E)).code
    check(code!==before.code && /^[a-f0-9]{16}$/.test(code))
    check(await send(C,'add_friend',before.code)==='invalid')
  })
  await test('cleanup.seed-intact',async()=>{
    check((await friends(A)).includes(B.id) && (await friends(B)).includes(A.id))
    same((await group(A,seed.gid)).members,[A.id,C.id,D.id])
    check(!(await friends(E)).length && !(await settings(E)).groups.length)
  })
}
