import { readFileSync } from 'node:fs'
import { chromium } from 'playwright-core'
import ts from 'typescript'
import sharp from 'sharp'
import { randomUUID } from 'node:crypto'
import { check, email, staging, test, transport } from './support.mjs'

const local='http://localhost:3000'
export const jpeg = async () => sharp({
  create:{width:64,height:64,channels:3,background:'#3969cc'}
}).jpeg().toBuffer()

async function imageChecks(page) {
  // Embed only a synthetic EXIF marker. Test the actual app implementation inside Chrome.
  const image=await sharp(await jpeg()).withExif({IFD0:{Artist:'EXIF_TEST_ONLY'}}).jpeg().toBuffer()
  check(image.includes('Exif') && image.includes('EXIF_TEST_ONLY'),'missing test EXIF')
  const code=ts.transpileModule(readFileSync('lib/image.ts','utf8'),{
    compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}
  }).outputText
  await page.addScriptTag({content:'{ const exports = {}; '+code+'; window.testResize = exports.resizeImage }'})
  for (const max of [320,1280]) {
    await test('local.image.EXIF.'+max,async()=>{
      const result=await page.evaluate(async ({bytes,max})=>{
        const file=new File([new Uint8Array(bytes)],'test.jpg',{type:'image/jpeg'})
        const blob=await window.testResize(file,max)
        return Array.from(new Uint8Array(await blob.arrayBuffer()))
      },{bytes:Array.from(image),max})
      const out=Buffer.from(result)
      const meta=await sharp(out).metadata()
      check(meta.format==='jpeg' && meta.width===64 && !meta.exif && !out.includes('EXIF_TEST_ONLY'))
    })
  }
  const loader=ts.transpileModule(readFileSync('lib/data.ts','utf8'),{
    compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}
  }).outputText
  const api={}
  let attempted=false
  const fake={storage:{from(){attempted=true;throw Error()}}}
  new Function('require','exports',loader)(name=>name==='./image'?{resizeImage:f=>f}:{supabase:fake},api)
  await test('local.image.invalid-file',async()=>{
    const raw=await page.evaluate(async()=>{
      const file=new File(['not an image'],'bad.jpg',{type:'image/jpeg'})
      return (await window.testResize(file,1280))===file
    })
    check(raw)
    const error=await api.savePost({me:'test',file:new Blob(['invalid'],{type:'image/jpeg'})}).then(()=>null,e=>e)
    check(error?.message.includes('変換')&&!attempted)
  })
  await test('local.avatar.type-size',async()=>{
    for (const invalid of [new Blob(['text'],{type:'text/plain'}),new Blob([],{type:'image/jpeg'}),
      new Blob([new Uint8Array(524289)],{type:'image/jpeg'})]) {
      const rejected=await api.updateAvatar('test',null,invalid).then(()=>false,err=>err.message.includes('512'))
      check(rejected && !attempted)
    }
  })
}

export async function browserChecks(password) {
  const browser=await chromium.launch({headless:true})
  let context
  try {
    context=await browser.newContext({viewport:{width:375,height:760},serviceWorkers:'block'})
    let authCalls=0
    let loggedOut=false
    let mode='none'
    async function handleRoute(route) {
      const request=route.request()
      const url=new URL(request.url())
      if (url.origin===local && ['GET','HEAD'].includes(request.method())) return route.continue()
      if (url.origin!==staging) return route.abort()
      if (url.pathname.startsWith('/auth/v1/')) authCalls++
      if (mode==='failure' && url.pathname==='/auth/v1/token') return route.abort('failed')
      if (mode==='signup' && url.pathname==='/auth/v1/signup') return route.fulfill({
        status:400,json:{code:'email_address_invalid',message:'Invalid example address'},
        headers:{'x-supabase-api-version':'2024-01-01','access-control-expose-headers':'x-supabase-api-version'}
      })
      if (mode==='pending' && url.pathname==='/auth/v1/signup') return route.fulfill({
        status:200,json:{id:randomUUID(),email:email('A'),identities:[]}
      })
      if (mode==='live') {
        // Never redirect a browser request to another project.
        if (request.method() !== 'GET' && !(request.method()==='POST' &&
            ['/auth/v1/token','/auth/v1/logout','/rest/v1/rpc/network_settings'].includes(url.pathname))) return route.abort()
        // Don't invalidate existing sessions on the user's devices.
        if (url.pathname==='/auth/v1/logout') url.searchParams.set('scope','local')
        const headers=new Headers()
        for (const [key,value] of Object.entries(request.headers())) {
          if (['apikey','authorization','accept','content-type','prefer','x-supabase-api-version'].includes(key)) headers.set(key,value)
        }
        const response=await transport(url,{method:request.method(),headers,body:request.postDataBuffer()})
        if(url.pathname==='/auth/v1/logout') loggedOut=response.ok
        return route.fulfill({status:response.status,body:Buffer.from(await response.arrayBuffer()),
          headers:{'access-control-allow-origin':local,'content-type':response.headers.get('content-type') || 'application/json'}})
      }
      return route.abort()
    }
    // Playwright route errors can contain request headers. Never pass them to the reporter.
    await context.route('**/*',route=>handleRoute(route).catch(()=>route.abort().catch(()=>{})))
    await context.routeWebSocket('**/*',socket=>{
      if(new URL(socket.url()).origin==='ws://localhost:3000') socket.connectToServer()
      else socket.close()
    })
    const page=await context.newPage()
    page.setDefaultTimeout(10000)
    if (!password) await imageChecks(page)
    await page.goto(local,{waitUntil:'domcontentloaded'})
    const button=name=>page.getByRole('button',{name,exact:true})
    const form=page.locator('main.gate form.gate__form')
    const submit=()=>form.locator('button.gate__btn').click()
    await form.waitFor()
    if (!password) {
      await test('local.login.required',async()=>{
        await submit()
        check(!authCalls && await form.locator(':invalid').count()>0)
      })
      await test('local.signup.confirmation-mismatch',async()=>{
        await button('新規登録').click()
        await form.locator('[name=email]').fill(email('A'))
        await form.locator('[name=password]').fill(randomUUID())
        await form.locator('[name=confirmation]').fill(randomUUID())
        await submit()
        await page.getByText('パスワードが一致しません。').waitFor()
        check(authCalls===0)
      })
      await test('local.signup.domain-feedback',async()=>{
        mode='signup'
        const value=randomUUID()
        await form.locator('[name=password]').fill(value)
        await form.locator('[name=confirmation]').fill(value)
        await submit()
        await form.getByRole('alert').filter({hasNotText:'一致しません'}).waitFor()
        const msg=await form.getByRole('alert').innerText()
        check(msg.includes('このメールアドレス'),msg.includes('通信')?'signup transport error':'generic signup error')
      })
      await test('local.login.network-feedback',async()=>{
        mode='failure'
        await page.getByRole('group',{name:'アカウント'}).getByText('ログイン').click()
        await form.locator('[name=email]').fill(email('A'))
        await form.locator('[name=password]').fill(randomUUID())
        await submit()
        await form.getByRole('alert').waitFor()
        check((await form.getByRole('alert').innerText()).includes('通信'),'generic credential error')
      })
      await test('local.signup.confirmation-screen',async()=>{
        mode='pending'
        await button('新規登録').click()
        const value=randomUUID()
        await form.locator('[name=email]').fill(email('A'))
        await form.locator('[name=password]').fill(value)
        await form.locator('[name=confirmation]').fill(value)
        await submit()
        await page.locator('main.gate [role=status]').filter({hasText:'登録を完了してください'}).waitFor()
      })
      return
    }
    mode='live'
    await form.locator('[name=email]').fill(email('A'))
    await form.locator('[name=password]').fill(password)
    await submit()
    await page.getByRole('combobox').waitFor()
    await test('browser.search-map-sheet',async()=>{
      await page.getByRole('combobox').fill('[STG-P2]')
      await page.getByRole('option').filter({hasText:'Campus Cafe'}).first().click()
      await page.getByRole('heading',{name:'[STG-P2] Campus Cafe'}).first().waitFor()
      await button('閉じる').click()
    })
    await test('browser.my-page',async()=>{
      await button('マイページ').click()
      await page.getByText('投稿数',{exact:true}).waitFor()
      await page.getByRole('group',{name:'マイページの表示切り替え'}).getByText('行きたい').click()
      await page.getByText('[STG-P2] Campus Cafe',{exact:true}).first().waitFor()
      await button('友達・設定').click()
      await button('友達コードを再発行').waitFor()
    })
    await test('browser.logout-local',async()=>{
      const signOut=page.locator('.me').getByRole('button',{name:'ログアウト',exact:true})
      check(await signOut.count()===1,'logout button missing or ambiguous')
      await signOut.click()
      await form.waitFor()
      check(loggedOut,'missing successful logout')
    })
  } finally {
    await context?.unrouteAll({behavior:'wait'}).catch(()=>{})
    await browser.close()
  }
}
