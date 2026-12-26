// Only the configured test project is allowed, including SDK redirects and browser requests.
import { createClient } from '@supabase/supabase-js'
import { lstatSync, readdirSync, readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
export const staging = 'https://qodjjvawphfpwayjvfdl.supabase.co'
class SafeError extends Error {}
export function check(value, message = 'unexpected result') {
  if (!value) throw new SafeError(message)
}
function configuration() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.NEXT_PUBLIC_SUPABASE_KEY
  if (url || key) {
    check(url === staging || url === staging + '/', 'wrong target')
    check(/^sb_publishable_[\w-]+$/.test(key ?? ''), 'expected publishable key')
    return key
  }
  const dir = '.next/dev/static/chunks/'
  const keys = new Set()
  for (const file of readdirSync(dir).filter(f => f.endsWith('.js'))) {
    const js = readFileSync(dir + file, 'utf8')
    if (!js.includes('lib/supabase.ts') || !js.includes('AuthGate.tsx')) continue
    const urls = [...js.matchAll(/["'](https:\/\/[a-z0-9-]+\.supabase\.co(?:\/[^"']*)?)["']/g)]
    check(urls.length > 0 && urls.every(m=>m[1] === staging || m[1] === staging+'/'), 'wrong target')
    for (const m of js.matchAll(/["'](sb_publishable_[\w-]+)["']/g)) keys.add(m[1])
  }
  check(keys.size === 1, 'expected one public config')
  return keys.values().next().value
}
let publicKey
export function publicConfig() {
  check(publicKey, 'preflight required')
  return publicKey
}
export const transport = (url, init={}) => {
  const u = new URL(url instanceof Request ? url.url : url)
  check(u.origin===staging && !u.username && !u.password, 'blocked target')
  return fetch(url,{...init,redirect:'error',signal:AbortSignal.timeout(18000)})
}

const results = []
export const hasFailures=()=>results.includes('FAIL')
class Skip extends SafeError {}
export function skip(reason) { throw new Skip(reason) }
export async function test(label, action) {
  try {
    await action()
    results.push('PASS')
    console.log('PASS', label)
    return true
  } catch (err) {
    const status = err instanceof Skip ? 'SKIP' : 'FAIL'
    results.push(status)
    // Never print the SDK response, request, browser trace, user input, or exception stack.
    console.log(status, label, err instanceof SafeError ? err.message : err?.name === 'TimeoutError' ? 'timeout' : 'operation failed')
    return false
  }
}
export function summary() {
  const n = kind => results.filter(x=>x===kind).length
  console.log('TOTAL',results.length,'PASS',n('PASS'),'FAIL',n('FAIL'),'SKIP',n('SKIP'))
  if (n('FAIL')) process.exitCode = 1
  else if (n('SKIP')) process.exitCode = 2
}

export async function preflight() {
  publicKey = configuration()
  const r = await transport(staging+'/auth/v1/settings',{headers:{apikey:publicKey}})
  check(r.ok, 'project settings HTTP '+r.status)
  const auth = await r.json()
  check(auth.external?.email === true, 'email auth unavailable')
  return auth
}
export function client() {
  check(publicKey, 'preflight required')
  return createClient(staging, publicKey, {
    auth: { persistSession:false, autoRefreshToken:false, detectSessionInUrl:false },
    global: { fetch:transport }
  })
}
export const labels = ['A','B','C','D','E']
export const email = label => 'test-' + label.toLowerCase() + '@example.com'
export function credentials() {
  const file = process.env.TOMO_TEST_INPUT
  let input
  if (file) {
    const info = lstatSync(file)
    check(info.isFile() && info.size < 4096 && !(info.mode & 0o077) && info.uid === process.getuid(), 'private input file required')
    input=readFileSync(file,'utf8')
  } else {
    if (!process.stdin.isTTY) skip('missing interactive terminal or TOMO_TEST_INPUT')
    // zsh reads the password without echo. Only the parent process receives its stdout.
    const prompt=spawnSync('/bin/zsh',['-f','-c',`
      read -r 'n?共通のパスワードなら1、別々なら5を入力してください '
      [[ $n = 1 || $n = 5 ]] || exit 1
      for i in A B C D E; do
        read -rs "p?テスト用パスワード $i " || exit 1
        echo >&2
        print -r -- "$p"
        [[ $n = 1 ]] && break
      done
      exit 0`],{encoding:'utf8',stdio:['inherit','pipe','inherit']})
    check(prompt.status===0,'private prompt failed')
    input=prompt.stdout
  }
  return parsePasswords(input)
}
export function parsePasswords(input) {
  const rows=input.replace(/\r?\n$/,'').split(/\r?\n/)
  check([1,5].includes(rows.length) && rows.every(Boolean), 'expected 1 or 5 non-empty lines')
  return Object.fromEntries(labels.map((l,i)=>[l,rows.length===1 ? rows[0] : rows[i]]))
}
function errorClass(error) {
  const code = error?.code
  if (typeof code === 'string' && /^(?:[0-9A-Z]{5}|PGRST\d+|invalid_credentials|email_not_confirmed|email_address_invalid|over_email_send_rate_limit|signup_disabled|unexpected_failure|over_request_rate_limit|captcha_failed|user_banned|email_provider_disabled|request_timeout)$/.test(code)) return code
  if (error?.name==='AuthRetryableFetchError' && !error.status) return 'network_error'
  if (typeof error?.status === 'number') return 'HTTP ' + error.status
  return 'SDK error'
}
export async function ok(promise) {
  const {data,error} = await promise
  if (error) throw new SafeError(errorClass(error))
  return data
}
export async function forbidden(promise, codes=['42501','PGRST202','PGRST205']) {
  const {error} = await promise
  check(error && codes.includes(error.code), error ? errorClass(error) : 'unexpected permission')
}
export async function refused(promise, expected) {
  const {error} = await promise
  check(error?.code==='P0001' && error.message===expected, error ? errorClass(error) : 'unexpected success')
}
export const settings = u => ok(u.db.rpc('network_settings'))
export const friends = async u => (await ok(u.db.from('friendships').select('friend_id'))).map(f=>f.friend_id).sort()
export const same = (items, expected) => check(JSON.stringify([...items].sort()) === JSON.stringify([...expected].sort()), 'set mismatch')

export async function login(label,password) {
  const db=client()
  const result=await ok(db.auth.signInWithPassword({email:email(label),password}))
  const user=result.user
  check(result.session && user?.email===email(label) && user.role==='authenticated' && !user.is_anonymous, 'unexpected identity')
  return {db,id:user.id,label}
}
export async function logout(u) {
  const {error} = await u.db.auth.signOut({scope:'local'})
  check(!error && !(await ok(u.db.auth.getSession())).session, 'session remained')
}
export async function anonymous() {
  const db = client()
  for (const [table,col] of Object.entries({posts:'id',profiles:'id',friendships:'user_id',groups:'id',group_members:'user_id',post_audiences:'post_id',post_companions:'post_id',wants:'user_id',spots:'id'})) {
    await test('anon.read.'+table,()=>forbidden(db.from(table).select(col).limit(1),['42501']))
  }
  await test('anon.settings',()=>forbidden(db.rpc('network_settings'),['42501','PGRST202']))
  await test('anon.search-quota',()=>forbidden(db.rpc('authorize_place_search',{p_reserve:false}),['42501']))
}

// Five reservations across five real accounts. No Geoapify calls or daily-limit exhaustion.
export async function checkSearchQuota(users) {
  const reserve=(u,spend)=>ok(u.db.rpc('authorize_place_search',{p_reserve:spend}))
  await test('search.shared-second-limit',async()=>{
    await new Promise(resolve=>setTimeout(resolve,1100))
    const results=await Promise.all(labels.map(label=>reserve(users[label],true)))
    check(results.filter(r=>r==='ok').length===4 && results.filter(r=>r==='limited').length===1,
      'one-second window inconclusive')
    check(await reserve(users.A,false)==='ok','cached request denied')
    await new Promise(resolve=>setTimeout(resolve,1100))
    check(await reserve(users.A,true)==='ok','limit did not reset')
  })
}
