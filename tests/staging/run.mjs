import { randomUUID } from 'node:crypto'
import { preflight, anonymous, login, logout, credentials, labels, client, ok, check, skip, test, summary } from './support.mjs'

const flags = new Set(process.argv.slice(2))
// An unhandled browser/SDK exception may contain the full HTTP request.
process.on('uncaughtException',()=>{
  console.error('FAIL runner.unhandled')
  process.exit(1)
})
const users = {}
let config
async function run() {
  if ((['--write','--verify-clean'].some(v=>flags.has(v)) && !flags.has('--users')) ||
      (['--rotate-e','--storage-only','--delivery-only'].some(v=>flags.has(v)) && !flags.has('--write')) ||
      (flags.has('--delivery-only') && flags.has('--synthetic-body')) ||
      (flags.has('--signup-only') && !flags.has('--signup'))) {
    return test('runner.flags',()=>check(false,'missing required flag'))
  }
  if (!await test('staging.project-and-email', async () => { config=await preflight() })) return
  if (flags.has('--delivery-only')) {
    if (!await test('delivery.sessions',async()=>{
      const passwords=credentials()
      for(const label of ['A','B']) users[label]=await login(label,passwords[label])
      check(users.A.id!==users.B.id)
    })) return
    const {deliveryChecks}=await import('./actions.mjs')
    return await deliveryChecks(users,flags.has('--verify-clean'))
  }
  if (flags.has('--signup')) {
    await test('signup.registration-accepted', async () => {
      check(!config.disable_signup, 'signup disabled')
      const db = client()
      // One reserved, non-deliverable address. Never retry automatically or create a real mailbox.
      const signup = await ok(db.auth.signUp({
        email:'test-phase2-'+randomUUID()+'@example.com',
        password:randomUUID()+randomUUID().toUpperCase(),
        options:{emailRedirectTo:'http://localhost:3000/'}
      }))
      check(signup.user?.id && signup.user.identities?.length > 0, 'no confirmed registration response')
      if (signup.session) await logout({db})
    })
    await test('signup.confirmation',()=>skip('reserved test address has no inbox'))
  }
  if (flags.has('--signup-only')) return
  await anonymous()
  if (flags.has('--browser')) {
    const { browserChecks } = await import('./browser.mjs')
    await test('browser.start',()=>browserChecks())
  }
  if (!flags.has('--users')) return
  let passwords
  if (!await test('auth.private-input',()=>{ passwords=credentials() })) return
  for (const label of labels) {
    const passed=await test('login.'+label,async()=>{
      const u=await login(label,passwords[label])
      users[label]=u
      check((await ok(u.db.auth.getUser())).user.id===u.id,'identity not verified')
    })
    if (!passed) return
  }
  if (!await test('auth.five-distinct-users',()=>check(new Set(Object.values(users).map(u=>u.id)).size===5))) return
  const { inspect,verifyCleanup } = await import('./inspect.mjs')
  const seed = await inspect(users)
  if (flags.has('--browser')) {
    const {browserChecks} = await import('./browser.mjs')
    await test('browser.auth-flow',()=>browserChecks(passwords.A))
  }
  if (flags.has('--write')) {
    if (!seed?.safe) return test('write.safety-guard',()=>skip('fixture mismatch'))
    const { writeChecks } = await import('./actions.mjs')
    await writeChecks(users, seed, flags,()=>login('B',passwords.B))
  }
  if (seed && flags.has('--verify-clean')) await verifyCleanup(users,seed)
}

try {
  await run()
} catch {
  await test('runner',()=>check(false, 'setup failed'))
} finally {
  for (const u of Object.values(users)) await test('logout.'+u.label,()=>logout(u))
  summary()
}
