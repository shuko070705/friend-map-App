import { createHash } from 'node:crypto'
import { get } from 'node:https'
import { CUISINES, cuisineForTerm, providerCuisines } from './food'
import { MAX_QUERY, NAME_RADII, NEARBY_RADII, searchPoint, searchTerm } from './placeQuery'
import type { Place } from './places'
import type { Genre } from './types'

type Config = { base: string; publicKey: string; geoKey: string }

// Geoapify の親カテゴリーは配下も含む。食品小売全体は対象にしない。
const foodCategories = [
  'catering',
  'commercial.food_and_drink.bakery',
  'commercial.food_and_drink.confectionery',
  'commercial.food_and_drink.chocolate',
  'commercial.food_and_drink.ice_cream',
]

// 併設の飲食店もタグ付けされたホテルや商業施設そのものは表示しない。
const excludedFacilities = [
  'accommodation', 'commercial.shopping_mall', 'tourism.attraction', 'leisure.park', 'office', 'administrative',
]

function matchesCategory(category: string, roots: string[]) {
  return roots.some(root => category === root || category.startsWith(root + '.'))
}

const cache = new Map<string, { expires: number; places: Place[] }>()
const reply = (status: number, places?: Place[]) => Response.json(places ?? null, {
  status, headers: { 'Cache-Control': 'private, no-store', Vary: 'Authorization' },
})

// Next の fetch 用デバッグログにキー付き URL を渡さない。転送も追跡しない。
function lookup(url: URL): Promise<unknown> {
  return new Promise((resolve, reject) => {
    get(url, { signal: AbortSignal.timeout(7000) }, (res) => {
      if (res.statusCode !== 200) {
        res.resume()
        reject()
        return
      }
      let body = ''
      res.setEncoding('utf8')
      res.on('error', reject)
      res.on('data', (chunk) => { body += chunk })
      res.on('end', () => {
        try { resolve(JSON.parse(body)) } catch { reject() }
      })
    }).on('error', reject)
  })
}

function genre(category: string): Genre | undefined {
  if (/ice_cream|dessert|chocolate|confectionery/.test(category)) return 'sweets'
  if (/cafe|coffee/.test(category)) return 'cafe'
  if (/\.bar|\.pub|\.biergarten|\.taproom/.test(category)) return 'izakaya'
  if (/restaurant|fast_food/.test(category)) return 'don'
}

function project(data: unknown, nearby: boolean): Place[] {
  const rows = nearby ? (data as { features?: unknown[] })?.features : (data as { results?: unknown[] })?.results
  if (!Array.isArray(rows)) throw new Error('Missing results')
  const places: Place[] = []
  for (const row of rows) {
    const item = nearby ? (row as { properties?: unknown })?.properties : row
    if (!item || typeof item !== 'object') continue
    const { name, lat, lon, address_line2, category, categories, result_type, cuisine, datasource } =
      item as Record<string, unknown>
    // Autocomplete は単一の category、Places は階層を含む categories を返す。
    if (!nearby && result_type != null && result_type !== 'amenity') continue
    const raw: unknown[] = nearby && Array.isArray(categories) ? categories : [category]
    const types = raw.filter((type): type is string => typeof type === 'string')
    if (types.some(type => matchesCategory(type, excludedFacilities))) continue
    const food = types.filter(type => matchesCategory(type, foodCategories))
    if (!food.length) continue
    if (typeof name !== 'string' || !name.trim() ||
        typeof lat !== 'number' || !(Math.abs(lat) <= 90) ||
        typeof lon !== 'number' || !(Math.abs(lon) <= 180)) continue
    const rawCuisine = (datasource as { raw?: { cuisine?: unknown } } | null)?.raw?.cuisine
    const cuisines = providerCuisines(food, cuisine ?? rawCuisine)
    places.push({
      name: name.trim(), lat, lng: lon,
      ...(cuisines.length ? { cuisines } : {}),
      address: typeof address_line2 === 'string' ? address_line2 : undefined,
      genre: genre(food.join(' ')),
    })
  }
  return places
}

export async function servePlaces(req: Request, config: Config, query = lookup) {
  const auth = req.headers.get('authorization')
  if (!auth || !/^Bearer [a-zA-Z0-9._-]{1,8192}$/.test(auth)) return reply(401)
  if (!req.headers.get('content-type')?.startsWith('application/json') ||
      Number(req.headers.get('content-length')) > 1024) return reply(400)
  const input = await req.json().catch(() => null)
  if (!input || typeof input.text !== 'string' || input.text.length > MAX_QUERY ||
      !Number.isFinite(input.lat) || Math.abs(input.lat) > 90 ||
      !Number.isFinite(input.lng) || Math.abs(input.lng) > 180) return reply(400)
  const text = searchTerm(input.text)
  const selected: unknown = input.cuisines ?? []
  if (!Array.isArray(selected) || selected.length > CUISINES.length ||
      !selected.every(c => CUISINES.includes(c))) return reply(400)
  const radii: readonly number[] = text ? NAME_RADII : NEARBY_RADII
  if (!radii.includes(input.radius) || text.length > MAX_QUERY || text.startsWith('#') ||
      /[\u0000-\u001f]/u.test(text)) return reply(400)

  const { base, publicKey, geoKey } = config
  if (!/^https:\/\/[a-z0-9]{20}\.supabase\.co$/.test(base) || !publicKey || !geoKey) return reply(503)
  const { lat, lng } = searchPoint(input)
  // 料理分類だけの検索は店名検索にせず、同じ1回の枠で Places を使う。
  const cuisine = cuisineForTerm(text)
  const byName = !!text && (!cuisine || cuisine === 'Other')
  const url = new URL(byName ? 'https://api.geoapify.com/v1/geocode/autocomplete' : 'https://api.geoapify.com/v2/places')
  // 丸めによるずれを含めて取得し、端末で指定半径に絞り込む。
  url.searchParams.set('filter', 'circle:' + [lng, lat, input.radius + 80].join(','))
  url.searchParams.set('bias', 'proximity:' + [lng, lat].join(','))
  url.searchParams.set('lang', !text || /[ぁ-ヿ㐀-鿿]/u.test(text) ? 'ja' : 'en')
  url.searchParams.set('limit', byName ? '12' : '20')
  if (byName) {
    // Autocomplete は categories 非対応。施設に限定し、project で飲食店だけを返す。
    url.searchParams.set('format', 'json')
    url.searchParams.set('type', 'amenity')
    url.searchParams.set('text', text)
  } else {
    const choices = cuisine ? [cuisine] : CUISINES.filter(c => selected.includes(c))
    const categories = choices.length && !choices.includes('Other')
      ? choices.map(c => 'catering.restaurant.' + c.toLowerCase()) : foodCategories
    url.searchParams.set('categories', categories.join(','))
  }

  // 公開店舗だけを短時間キャッシュ。認証・利用枠判定は毎回 DB に任せる。
  const key = createHash('sha256').update(url.href).digest('hex')
  const hit = cache.get(key)
  const cached = hit && hit.expires > Date.now() ? hit.places : undefined
  try {
    const decision = await fetch(base + '/rest/v1/rpc/authorize_place_search', {
      method: 'POST', headers: { apikey: publicKey, Authorization: auth, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_reserve: !cached }),
      cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(5000),
    })
    if (decision.status === 401 || decision.status === 403) return reply(401)
    if (!decision.ok) return reply(503)
    const permission = await decision.json()
    if (permission === 'limited') return reply(429)
    if (permission === 'unauthorized') return reply(401)
    if (permission !== 'ok') return reply(503)
    if (cached) return reply(200, cached)
    if (req.signal.aborted) return reply(408)
    url.searchParams.set('apiKey', geoKey)
    const places = project(await query(url), !byName)
      .filter(p => byName || !cuisine || p.cuisines?.includes(cuisine))
    if (cache.size >= 150) cache.delete(cache.keys().next().value!)
    cache.set(key, { places, expires: Date.now() + 300_000 })
    return reply(200, places)
  } catch {
    return reply(503)
  }
}
