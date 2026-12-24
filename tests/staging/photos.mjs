import { servePhoto } from '../../lib/photoDelivery.ts'
import { check, ok, staging, test, publicConfig } from './support.mjs'

const fixtures = new Map()
const priorReads = new Set()
const synthetic = process.argv.includes('--synthetic-body')
export function registerFixture(bucket,path,bytes) {
  fixtures.set(bucket+'/'+path,bytes)
}

// No infrastructure credentials in this test. Only the final bytes are
// simulated: servePhoto still authorizes via the actual signed-in user's RPC.
async function syntheticBody(bucket,path) {
  const bytes=fixtures.get(bucket+'/'+path)
  check(bytes)
  return new Response(bytes,{headers:{'content-type':'image/jpeg'}})
}
export async function photoRequest(u,bucket,path,method='POST',live=false) {
  const headers={'X-Photo-Bucket':bucket,'X-Photo-Path':path}
  const session=(await ok(u.db.auth.getSession())).session
  if(session) headers.Authorization='Bearer '+session.access_token
  const req=new Request('http://localhost:3000/api/photo',{method,headers,redirect:'error',cache:'no-store'})
  const res=synthetic && !live ? await servePhoto(req,staging,publicConfig(),syntheticBody) : await fetch(req)
  check(res.headers.get('cache-control')?.includes('no-store'),'missing no-store')
  return res
}
export async function fileRead(u,bucket,path,allowed) {
  const response=await photoRequest(u,bucket,path)
  if(allowed) {
    check(response.status===200,'photo server HTTP '+response.status)
    check(response.headers.get('content-type')==='image/jpeg' &&
      Buffer.from(await response.arrayBuffer()).equals(fixtures.get(bucket+'/'+path)),'unexpected image bytes')
  } else {
    check(response.status===(u.id?404:401) && !(await response.arrayBuffer()).byteLength,'expected access denial')
    if(synthetic && process.argv.includes('--browser')) {
      const actual=await photoRequest(u,bucket,path,'POST',true)
      check(actual.status===response.status && !(await actual.arrayBuffer()).byteLength,'Next denial mismatch')
    }
  }
  const key=path+u.label
  // A direct client must be denied from the first read (no CDN warm-up).
  const direct=async()=>{
    const {error}=await u.db.storage.from(bucket).download(path)
    check(error && [400,401,403,404].includes(Number(error.statusCode ?? error.status)) &&
      /not found|unauthorized|not allowed|permission|does not exist|access denied|no authorization/i.test(error.message),
      'direct storage denial not confirmed')
  }
  if(allowed) {
    await direct()
    priorReads.add(key)
  } else if(priorReads.delete(key)) {
    await test('direct.reopen.'+bucket+'.'+u.label,direct)
  } else {
    await direct()
  }
}
