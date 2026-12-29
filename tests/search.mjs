import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { test } from 'node:test'
import { PGlite } from '@electric-sql/pglite'

registerHooks({ resolve(id, ctx, next) {
  return next(['./placeQuery', './geo', './food'].includes(id) ? id + '.ts' : id, ctx)
} })
const { matchesSearch, suggestPlaces, closestPlaces, nearCampus, findSpotCandidates,
  validSpotName, validSpotPosition } = await import('../lib/places.ts')
const { servePlaces } = await import('../lib/placeSearchServer.ts')
const tokyo = { lat: 35.65948, lng: 139.70054 }
const campus = { lat: 44.976, lng: -93.235 }
const local = { ...campus, name: 'Insomnia Cookies' }

test('manual spots require a valid name and map coordinates', () => {
  assert.ok(validSpotName('店'.repeat(150)))
  for (const name of ['', '　 ', '店'.repeat(151), '一\n二']) assert.ok(!validSpotName(name))
  assert.ok(validSpotPosition({ lat: -90, lng: 180 }))
  for (const coords of [{ lat: 91 }, { lat: NaN }, { lng: -181 }, { lng: Infinity }]) {
    assert.ok(!validSpotPosition({ ...tokyo, ...coords }))
  }
})

test('manual candidates include only nearby visible branches, exact and similar names', () => {
  const exact = { ...local, name: 'Ｉｎｓｏｍｎｉａ　Cookies', posts: [{}] }
  const similar = { ...exact, name: 'Insomnia Cokies', lat: campus.lat + 0.0002 }
  const others = [similar, { ...exact, lat: campus.lat + 0.001 }, { ...exact, posts: [] },
    { ...exact, name: 'Another bakery' }, exact]
  assert.deepEqual(findSpotCandidates(others, local, true), [exact, similar])
  assert.deepEqual(findSpotCandidates(others, local), [exact])
  assert.deepEqual(findSpotCandidates(others, { ...local, name: ' ' }, true), [])
})

test('case, width, kana, punctuation, typos and existing tags', () => {
  for (const q of ['INSOMNIA', 'Ｉｎｓｏｍｎｉａ', 'insomnia cokies']) assert.ok(matchesSearch(local, q))
  assert.ok(matchesSearch({ name: 'スターバックス' }, 'すたーばくす'))
  assert.ok(matchesSearch({ name: "Al’s Breakfast" }, "AL'S b"))
  assert.ok(matchesSearch({ ...local, tags: ['深夜'] }, '#深夜'))
  assert.equal(matchesSearch(local, '一蘭'), false)
  const other = { ...campus, name: 'Coffee' }
  const branch = { ...local, lat: campus.lat + 0.001 }
  assert.equal(suggestPlaces([], [], 'insomnia cokies', campus, [other, branch])[0].place, branch)
})

test('changing center excludes Minnesota from Japan for every source', () => {
  assert.equal(nearCampus(tokyo), false)
  assert.equal(nearCampus(campus), true)
  const search = center => suggestPlaces([{ ...local, id: '1' }], [local], 'insomnia cokies', center, [local])
  assert.deepEqual(search(tokyo), [])
  assert.equal(search(campus).length, 1)
  assert.equal(search(campus)[0].place.id, '1')
})

test('same name within 40 m merges, separate branches remain, exact radius and order', () => {
  const shop = { ...tokyo, name: '道頓堀 今井 本店' }
  const duplicate = { ...shop, lat: shop.lat + 0.0001, name: '道頓堀今井本店' }
  const branch = { ...shop, lat: shop.lat + 0.001 }
  assert.deepEqual(closestPlaces([branch, duplicate, shop, local], tokyo, 350), [shop, branch])
  assert.equal(suggestPlaces([], [], '今井', tokyo, [branch, duplicate, shop]).length, 2)
  assert.deepEqual(closestPlaces([branch], tokyo, 100), [])
})

const config = { base: 'https://localtestlocaltestaa.supabase.co', publicKey: randomUUID(), geoKey: randomUUID() }
const user = randomUUID()
function request(options = {}, token = user) {
  return new Request('http://localhost/api/places', {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) },
    body: JSON.stringify({ ...tokyo, text: '一蘭', radius: 5000, ...options }),
  })
}

test('reject missing login, invalid coordinates, radii and private tags before network', async t => {
  const network = t.mock.method(globalThis, 'fetch', () => { throw Error() })
  assert.equal((await servePlaces(request({}, null), config)).status, 401)
  for (const bad of [{ lat: 91 }, { lng: null }, { radius: 500000 }, { text: '＃個人' }, { text: 'a'.repeat(81) }])
    assert.equal((await servePlaces(request(bad), config)).status, 400)
  assert.equal(network.mock.callCount(), 0)
})

test('shared cache rechecks sessions, rounds coordinates and strips provider metadata', async t => {
  const reservations = []
  let permission = 'ok'
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(url, config.base + '/rest/v1/rpc/authorize_place_search')
    assert.equal(init.headers.Authorization, 'Bearer ' + user)
    reservations.push(JSON.parse(init.body).p_reserve)
    return Response.json(permission)
  })
  let calls = 0
  const lookup = async url => {
    calls++
    assert.equal(url.origin, 'https://api.geoapify.com')
    assert.equal(url.searchParams.get('bias'), 'proximity:139.701,35.659')
    assert.equal(url.searchParams.get('lang'), 'ja')
    assert.equal(url.searchParams.get('format'), 'json')
    assert.equal(url.searchParams.get('type'), 'amenity')
    assert.ok(url.searchParams.get('apiKey') === config.geoKey)
    return { results: [
      { name: '一蘭', lat: 35.66, lon: 139.7, category: 'catering.restaurant', raw: config.geoKey },
      { name: 'ホテル', lat: 35.66, lon: 139.7, category: 'accommodation.hotel' },
      { name: 'bad', category: 'catering.cafe' },
    ] }
  }
  for (const lat of [35.65948, 35.6594]) {
    const response = await servePlaces(request({ lat }), config, lookup)
    assert.equal(response.status, 200)
    assert.match(response.headers.get('cache-control'), /no-store/)
    const body = await response.text()
    assert.ok(!body.includes(config.geoKey))
    assert.deepEqual(JSON.parse(body), [{ name: '一蘭', lat: 35.66, lng: 139.7, genre: 'don' }])
  }
  permission = 'unauthorized'
  assert.equal((await servePlaces(request(), config, lookup)).status, 401)
  assert.deepEqual(reservations, [true, false, false])
  assert.equal(calls, 1)
})

test('limit and missing migration fail closed, provider errors are not echoed', async t => {
  let decision = Response.json('limited')
  t.mock.method(globalThis, 'fetch', () => decision)
  let calls = 0
  const search = () => servePlaces(request({ text: 'alf' }), config, async url => {
    calls++
    assert.equal(url.searchParams.get('lang'), 'en')
    throw Error(url.href)
  })
  assert.equal((await search()).status, 429)
  decision = new Response(null, { status: 404 })
  assert.equal((await search()).status, 503)
  assert.equal(calls, 0)
  decision = Response.json('ok')
  const result = await search()
  assert.equal(result.status, 503)
  assert.equal(calls, 1)
  assert.ok(!(await result.text()).includes(config.geoKey))
})

const food = [
  'catering.restaurant.ramen', 'catering.cafe', 'catering.bar', 'catering.pub', 'catering.fast_food',
  'catering.ice_cream', 'catering.food_court', 'commercial.food_and_drink.bakery',
  'commercial.food_and_drink.confectionery', 'commercial.food_and_drink.chocolate', 'commercial.food_and_drink.ice_cream',
]
const excluded = [
  'building.residential', 'highway', 'accommodation.hotel', 'tourism.attraction', 'leisure.park',
  'commercial.shopping_mall', 'commercial.food_and_drink.butcher', 'office', 'administrative',
  'catering_equipment', 'commercial.food_and_drink.bakery_supplies', null, undefined, 7,
]
const candidate = (category, index) => ({ name: '候補' + index, lat: 35.66, lon: 139.7, category })

test('food only for both autocomplete and expanded name search, even with mixed provider results', async t => {
  t.mock.method(globalThis, 'fetch', () => Response.json('ok'))
  for (const radius of [5000, 20000]) {
    const response = await servePlaces(request({ text: "AL'S B", radius }), config, async url => {
      assert.equal(url.searchParams.get('text'), "al's b")
      assert.equal(url.searchParams.get('type'), 'amenity')
      return { results: [
        ...[...food, ...excluded].map(candidate),
        { ...candidate('catering.cafe', 90), result_type: 'street' },
        { ...candidate('catering.restaurant', 91), result_type: 'building' },
      ] }
    })
    assert.deepEqual((await response.json()).map(p => p.name), food.map((_, i) => '候補' + i))
  }
})

test('nearby requests only food categories, checks returned categories and uses at most one credit', async t => {
  t.mock.method(globalThis, 'fetch', () => Response.json('ok'))
  const res = await servePlaces(request({ text: '', radius: 350 }), config, async url => {
    assert.equal(url.pathname, '/v2/places')
    assert.equal(url.searchParams.get('limit'), '20')
    assert.deepEqual(url.searchParams.get('categories').split(','), [
      'catering', ...food.filter(type => type.startsWith('commercial.')),
    ])
    const features = [...food, ...excluded].map((type, i) => ({
      properties: { ...candidate(undefined, i), categories: ['building', type] },
    }))
    features.push({ properties: { ...candidate(undefined, 99), categories: ['accommodation.hotel', 'catering.restaurant'] } })
    return { features }
  })
  const places = await res.json()
  assert.deepEqual(places.map(p => p.name), food.map((_, i) => '候補' + i))
  assert.equal(places[1].genre, 'cafe')
})

test('SQL enforces session, role, per-user, shared 24 h and per-second limits', async () => {
  const db = new PGlite()
  const session = randomUUID()
  try {
    await db.exec(`
      create role anon; create role authenticated;
      create schema tomo_private; grant usage on schema tomo_private to authenticated;
      create schema auth;
      create table auth.sessions (id uuid, user_id uuid, not_after timestamptz);
      create function auth.uid() returns uuid language sql as $$ select '${user}'::uuid $$;
      create function auth.jwt() returns jsonb language sql as $$ select '{"session_id":"${session}"}'::jsonb $$;
    `)
    await db.exec(readFileSync('supabase/search_quota.sql', 'utf8'))
    const reserve = async (spend=true) =>
      (await db.query('select public.authorize_place_search($1) as result', [spend])).rows[0].result
    await db.exec('set role anon')
    await assert.rejects(reserve(), /permission denied/)
    await db.exec('set role authenticated')
    await assert.rejects(db.query('select * from tomo_private.search_usage'), /permission denied/)
    assert.equal(await reserve(false), 'unauthorized')
    await db.exec(`reset role; insert into auth.sessions values ('${session}','${user}',null); set role authenticated`)
    assert.equal(await reserve(false), 'ok')
    for (let i=0; i<4; i++) assert.equal(await reserve(), 'ok')
    assert.equal(await reserve(), 'limited')
    await db.exec(`reset role; delete from tomo_private.search_usage;
      insert into tomo_private.search_usage select '${user}', now()-interval '2 minutes' from generate_series(1,250)`)
    assert.equal(await reserve(), 'limited')
    await db.exec(`update tomo_private.search_usage set actor=gen_random_uuid()`)
    assert.equal(await reserve(), 'ok')
    await db.exec(`insert into tomo_private.search_usage select gen_random_uuid(), now()-interval '1 hour' from generate_series(1,2249)`)
    assert.equal(await reserve(), 'limited')
    assert.equal(await reserve(false), 'ok')
    await db.exec("update tomo_private.search_usage set used_at=now()-interval '25 hours'")
    assert.equal(await reserve(), 'ok')
    assert.equal((await db.query('select * from tomo_private.search_usage')).rows.length, 1)
  } finally { await db.close() }
})

const { CUISINES, matchesFood, NO_FOOD_FILTERS, providerCuisines } = await import('../lib/food.ts')

test('explicit cuisine categories, Japanese and English aliases, no inferred diets', () => {
  for (const c of CUISINES.slice(0, -1)) {
    assert.deepEqual(providerCuisines(['catering.restaurant.' + c.toLowerCase()]), [c])
  }
  assert.deepEqual(providerCuisines(['catering.restaurant.ramen'], 'asian;fusion'), [])
  assert.deepEqual(providerCuisines([], 'chinese; Korean,CHINESE'), ['Chinese', 'Korean'])
  const posted = { ...local, cuisines: ['Chinese'], foodTags: ['Healthy', 'Gluten-Free'] }
  for (const term of ['中華', 'CHINESE', '中華 ヘルシー', '#healthy', 'グルテンフリー', 'gluten free'])
    assert.ok(matchesSearch(posted, term), term)
  assert.equal(matchesSearch(posted, 'Vegan'), false)
})

test('OR within each group, AND across groups, unclassified shops stay visible by default', () => {
  const filters = { cuisines:['Chinese','Korean'], foodTags:['Healthy','Vegan'] }
  assert.ok(matchesFood(local, NO_FOOD_FILTERS))
  assert.ok(matchesFood({cuisines:['Korean']},{cuisines:['Korean'],foodTags:[]}))
  for (const c of filters.cuisines) for (const t of filters.foodTags) {
    assert.ok(matchesFood({cuisines:[c],foodTags:[t]},filters))
  }
  for (const place of [local,{cuisines:['Chinese']},{foodTags:['Healthy']},
    {cuisines:['Thai'],foodTags:['Healthy']},{cuisines:['Korean'],foodTags:['Halal']}])
    assert.equal(matchesFood(place,filters),false)
  assert.equal(matchesFood(local,{cuisines:['Other'],foodTags:[]}),false)
})

test('autocomplete and nearby search keep cuisine evidence only, reject arbitrary categories', async t => {
  const gate = t.mock.method(globalThis, 'fetch', async () => Response.json('ok'))
  assert.equal((await servePlaces(request({cuisines:['hotel']}),config)).status,400)
  assert.equal(gate.mock.callCount(),0)
  const byName = await servePlaces(request({text:'Example'}),config,async () => ({ results:[
    { ...candidate('catering.restaurant.korean',0), datasource:{raw:{diet:'vegan'}} },
    { ...candidate('catering.restaurant',1), datasource:{raw:{cuisine:'thai',private:'none'}} },
    { ...candidate('catering.restaurant',2), name:'Healthy French Sushi' },
  ] }))
  const result = await byName.json()
  assert.deepEqual(result.map(p=>p.cuisines),[['Korean'],['Thai'],undefined])
  assert.ok(result.every(p=>!p.foodTags && !p.datasource))
  for (const text of ['', '中華料理', 'CHINESE']) {
    const response=await servePlaces(request({text, radius:text ? 5000 : 350,cuisines:['Korean','Chinese']}),config,
      async url=>{
        assert.equal(url.pathname,'/v2/places')
        assert.equal(url.searchParams.get('categories'),text ? 'catering.restaurant.chinese' :
          'catering.restaurant.chinese,catering.restaurant.korean')
        return {features:[{properties:{...candidate(undefined,0),categories:['catering.restaurant.chinese']}}]}
      })
    assert.deepEqual((await response.json())[0].cuisines,['Chinese'])
  }
})
