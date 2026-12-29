import assert from 'node:assert/strict'
import { test } from 'node:test'
import { randomUUID } from 'node:crypto'
import sharp from 'sharp'
import { servePhoto } from '../lib/photoDelivery.ts'
import { downloadPhoto } from '../lib/image.ts'

// No external requests. Check the HTTP contract, including retries of exactly
// the same URL, independently of Staging and of any server credential.
const base='https://localtestlocaltestaa.supabase.co'
const path=randomUUID()+'/'+randomUUID()+'.jpg'
const photo=new Uint8Array([255,216,255,217])
const actor=randomUUID()
const request=(user=actor,bucket='photos',name=path,method='POST')=>new Request('http://localhost/api/photo',{
  method,headers:{'X-Photo-Bucket':bucket,'X-Photo-Path':name,...(user?{Authorization:'Bearer '+user}:{})}
})
function serve(req,read) {
  return servePhoto(req,base,'unused',read)
}
function thumb(bucket='photos',user=actor) {
  const req=request(user,bucket)
  req.headers.set('X-Photo-Size','thumb')
  return req
}
function fresh() {
  return new Response(photo,{headers:{'Content-Type':'image/jpeg','Cache-Control':'public','ETag':'upstream'}})
}
function noCache(res) {
  assert.match(res.headers.get('cache-control'),/private, no-store/)
  for(const name of ['CDN-Cache-Control','Vercel-CDN-Cache-Control']) assert.equal(res.headers.get(name),'no-store')
  for(const name of ['location','etag','set-cookie']) assert.equal(res.headers.get(name),null)
}
async function withTransport(mock,fn) {
  const original=globalThis.fetch
  globalThis.fetch=mock
  try { await fn() } finally { globalThis.fetch=original }
}
test('no unauthenticated reads, unexpected methods, buckets or malformed paths',async()=>{
  let calls=0
  await withTransport(()=>{calls++},async()=>{
    for (const [req,status] of [[request(null),401],[request(actor,'other'),404],[request(actor,'photos','bad.jpg'),404],
        [request(actor,'photos',path,'GET'),405]]) {
      const result=await serve(req,()=>{calls++})
      assert.equal(result.status,status)
      noCache(result)
    }
  })
  assert.equal(calls,0)
})
test('same URL and session always recheck, including a switch of users',async()=>{
  const decisions=[true,false,false]
  let reads=0
  await withTransport(async(url,init)=>{
    assert.equal(url,base+'/rest/v1/rpc/can_read_photo')
    assert.equal(init.cache,'no-store')
    assert.equal(init.redirect,'error')
    assert.equal(init.method,'POST')
    assert.deepEqual(JSON.parse(init.body),{p_bucket:'photos',p_path:path})
    return Response.json(decisions.shift())
  },async()=>{
    for(const [user,status] of [[actor,200],[actor,404],[randomUUID(),404]]) {
      const res=await serve(request(user),()=>{reads++;return fresh()})
      noCache(res)
      assert.equal(res.status,status)
      assert.equal((await res.arrayBuffer()).byteLength,status===200?photo.length:0)
    }
  })
  assert.equal(decisions.length,0)
  assert.equal(reads,1)
})
test('RPC failures and non-boolean responses fail closed',async()=>{
  let reads=0
  for(const result of [()=>Response.json('true'),()=>new Response(null,{status:401}),
    ()=>Response.json(true,{status:500}),()=>{throw Error()}]) {
    await withTransport(result,async()=>{
      const res=await serve(request(),()=>{reads++})
      assert.ok(!res.ok)
      assert.equal(await res.text(),'')
      noCache(res)
    })
  }
  assert.equal(reads,0)
})
test('photo quota rejects before the privileged read and never caches the error',async()=>{
  let reads=0
  await withTransport(async()=>new Response(null,{status:429}),async()=>{
    const res=await serve(request(),()=>{reads++;return fresh()})
    assert.equal(res.status,429)
    noCache(res)
    assert.equal(reads,0)
  })
})
test('malformed, oversized or unavailable upstream images never reach the client',async()=>{
  await withTransport(()=>Response.json(true),async()=>{
    for(const bad of [()=>new Response('not jpeg'),()=>new Response(null,{status:403}),
      ()=>new Response(photo,{headers:{'content-type':'image/jpeg','content-length':'524289'}}),
      ()=>{throw Error('private detail')}]) {
      const res=await serve(request(actor,'profile-photos'),bad)
      assert.ok(!res.ok)
      noCache(res)
      assert.equal(await res.text(),'')
    }
  })
})
test('5 MiB is delivered as a stream without upstream cache headers',async()=>{
  await withTransport(()=>Response.json(true),async()=>{
    const source=new Response(new Uint8Array(5242880),{headers:{'content-length':'5242880','content-type':'image/jpeg'}})
    const res=await serve(request(),()=>source)
    assert.equal(res.status,200)
    assert.equal(res.body,source.body)
    noCache(res)
    assert.equal((await res.arrayBuffer()).byteLength,5242880)
  })
})

test('thumbnails retain the live session, visibility and read quota checks',async()=>{
  let reads=0, calls=0
  const invalid=thumb()
  invalid.headers.set('X-Photo-Size','4096')
  const decisions=[new Response(null,{status:401}),Response.json(false),new Response(null,{status:429})]
  await withTransport(async()=>decisions[calls++],async()=>{
    for(const [req,status] of [[invalid,400],[thumb('photos',null),401],[thumb(),401],
      [thumb('profile-photos'),404],[thumb(),429]]) {
      const res=await serve(req,()=>{reads++;return fresh()})
      assert.equal(res.status,status)
      noCache(res)
    }
  })
  assert.equal(reads,0)
  assert.equal(calls,3)
})

test('fixed size private JPEGs leave original card photos intact',async()=>{
  const source=await sharp({create:{width:1280,height:960,channels:3,background:'#abcdab'}})
    .withExif({IFD0:{Artist:'test'}}).jpeg().toBuffer()
  let reads=0, calls=0
  await withTransport(async()=>{calls++;return Response.json(true)},async()=>{
    for(const [req,width] of [[thumb(),160],[thumb('profile-photos'),208],[request(),1280]]) {
      const res=await serve(req,()=>{
        reads++
        return new Response(source,{headers:{'content-type':'image/jpeg'}})
      })
      noCache(res)
      assert.equal(res.status,200)
      const out=Buffer.from(await res.arrayBuffer())
      const meta=await sharp(out).metadata()
      assert.equal(meta.width,width)
      assert.equal(meta.format,'jpeg')
      if(width===1280) assert.deepEqual(out,source)
      else {
        assert.equal(meta.height,width)
        assert.ok(out.length<source.length)
        assert.ok(!meta.exif)
        assert.match(res.headers.get('server-timing'),/^auth;dur=\d+, storage;dur=\d+, download;dur=\d+, resize;dur=\d+$/)
      }
    }
  })
  assert.equal(reads,3)
  assert.equal(calls,3)
})

test('thumbnails reject non-JPEG and over-limit bodies without Content-Length',async()=>{
  await withTransport(()=>Response.json(true),async()=>{
    const oversized=new Uint8Array(524289)
    oversized.set(photo)
    for (const body of ['not an image',oversized]) {
      const res=await serve(thumb('profile-photos'),()=>new Response(body,{headers:{'content-type':'image/jpeg'}}))
      assert.equal(res.status,502)
      noCache(res)
    }
  })
})

test('a card always gets full size, pins can join a pending card or pin',async()=>{
  const db={auth:{getSession:async()=>({data:{session:{access_token:actor}}})}}
  const sizes=[]
  await withTransport(async (_url,{headers,priority})=>{
    sizes.push([headers['X-Photo-Size'],priority])
    return fresh()
  },async()=>{
    const pin=()=>downloadPhoto(db,'photos',path,undefined,'thumb')
    await Promise.all([pin(),pin(),downloadPhoto(db,'photos',path)])
    assert.deepEqual(sizes,[['thumb','low'],[undefined,'high']])
    sizes.length=0
    await Promise.all([downloadPhoto(db,'photos',path),pin()])
    assert.deepEqual(sizes,[[undefined,'high']])
  })
})
test('browser requests same-origin endpoint with no credentials in URL, no redirects or caching',async()=>{
  const db={auth:{getSession:async()=>({data:{session:{access_token:actor}}})}}
  let calls=0
  await withTransport(async(url,init)=>{
    calls++
    assert.equal(url,'/api/photo')
    assert.equal(init.cache,'no-store')
    assert.equal(init.credentials,'omit')
    assert.equal(init.redirect,'error')
    assert.equal(init.headers['X-Photo-Path'],path)
    assert.equal(init.headers['X-Photo-Bucket'],'photos')
    return calls===1?fresh():new Response(null,{status:404})
  },async()=>{
    assert.equal((await downloadPhoto(db,'photos',path)).data?.size,photo.length)
    assert.equal((await downloadPhoto(db,'photos',path)).data,null)
  })
  assert.equal(calls,2)
})

test('only concurrent requests for the same photo and session share one response', async () => {
  let token = randomUUID()
  const db = {auth:{getSession:async()=>({data:{session:{access_token:token}}})}}
  const release = Promise.withResolvers()
  let calls = 0
  await withTransport(async () => {
    calls++
    await release.promise
    return fresh()
  }, async () => {
    const pin = downloadPhoto(db,'photos',path)
    const card = downloadPhoto(db,'photos',path)
    const avatar = downloadPhoto(db,'profile-photos',path)
    const other = downloadPhoto(db,'photos',randomUUID()+'/'+randomUUID()+'.jpg')
    token = randomUUID()
    const nextSession = downloadPhoto(db,'photos',path)
    release.resolve()
    const responses = await Promise.all([pin,card,avatar,other,nextSession])
    assert.ok(responses.every(result=>result.data?.size===photo.length))
    assert.equal(calls,4)
    await downloadPhoto(db,'photos',path)
    assert.equal(calls,5)
  })
})

test('a closed card does not cancel a visible pin, the last viewer cancels the read', async () => {
  const db = {auth:{getSession:async()=>({data:{session:{access_token:actor}}})}}
  const pin = new AbortController(), card = new AbortController()
  const started = Promise.withResolvers()
  let calls = 0
  await withTransport(async (_url,{signal}) => {
    calls++
    if (calls>1) return fresh()
    started.resolve(signal)
    return new Promise(resolve=>signal.addEventListener('abort',()=>resolve(new Response(null,{status:499}))))
  }, async () => {
    const first = downloadPhoto(db,'photos',path,pin.signal)
    const second = downloadPhoto(db,'photos',path,card.signal)
    const active = await started.promise
    card.abort()
    assert.equal(active.aborted,false)
    pin.abort()
    assert.equal(active.aborted,true)
    const reopened = downloadPhoto(db,'photos',path)
    assert.equal((await first).data,null)
    assert.equal((await second).data,null)
    assert.ok((await reopened).data)
    assert.equal(calls,2)
  })
})

test('failed or quota-limited reads are never retained or retried automatically', async () => {
  const db = {auth:{getSession:async()=>({data:{session:{access_token:actor}}})}}
  const statuses = [401,404,429,503]
  let calls = 0
  await withTransport(async () => {
    const status = statuses[calls++]
    if (status) return new Response(null,{status})
    if (calls===5) throw new Error('offline')
    return fresh()
  },async () => {
    for (const [i] of statuses.entries()) {
      assert.equal((await downloadPhoto(db,'photos',path)).data,null)
      assert.equal(calls,i+1)
    }
    await assert.rejects(downloadPhoto(db,'photos',path))
    assert.ok((await downloadPhoto(db,'photos',path)).data)
    assert.equal(calls,6)
  })
})
