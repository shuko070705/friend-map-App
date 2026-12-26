// General-user sessions only. Input comes from a private pipe or interactive prompts.
import { fstatSync, readFileSync } from 'node:fs'
import { check, credentials, labels, login, ok, parsePasswords, publicConfig, staging, test, transport } from './support.mjs'

export function currentPasswords() {
  check(!process.env.TOMO_TEST_INPUT,'use hidden input for session checks')
  if (process.stdin.isTTY) return credentials()
  check(fstatSync(0).isFIFO(),'private pipe required')
  return parsePasswords(readFileSync(0,'utf8'))
}

// Run only after verifying all five original identities. Never print SDK responses.
export async function revokeSessions(users,passwords) {
  for (const label of labels) {
    const {db,id}=users[label]
    const old=(await ok(db.auth.getSession())).session
    const probe=new Request(staging+'/rest/v1/rpc/authorize_place_search',{
      method:'POST',headers:{apikey:publicConfig(),authorization:'Bearer '+old.access_token,'Content-Type':'application/json'},
      body:JSON.stringify({p_reserve:false})
    })
    if(!await test('session.end-all.'+label,async()=>{
      check(await ok(db.rpc('authorize_place_search',{p_reserve:false}))==='ok','session check unavailable')
      // Sign out from a second session so the first one represents another device.
      const other=await login(label,passwords[label])
      check(other.id===id,'unexpected second session')
      await ok(other.db.auth.signOut({scope:'global'}))
      check(!(await ok(other.db.auth.getSession())).session,'session remained')
      const r=await transport(probe)
      check(r.status===401 || (r.ok && await r.json()==='unauthorized'),'session revocation unconfirmed')
    })) return false
    if(!await test('login.again.'+label,async()=>{
      users[label]=await login(label,passwords[label])
      check(users[label].id===id,'identity changed')
    })) return false
  }
  return true
}
