import { distanceM } from './geo'
import type { Genre, Spot } from './types'

export type Place = { name: string; lat: number; lng: number; address?: string; genre?: Genre }
type LatLng = { lat: number; lng: number }

// 隣の店をまとめないよう、同名で近い店だけを候補にする。最終判断は投稿者に任せる。
export function findSpotCandidate(spots: Spot[], place: Place) {
  const normalize = (name: string) => name.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase()
  const name = normalize(place.name)
  return spots
    .filter((s) => name && normalize(s.name) === name && distanceM(s, place) <= 40)
    .sort((a, b) => distanceM(a, place) - distanceM(b, place))[0]
}

function genreFrom(kind?: string): Genre | undefined {
  switch (kind) {
    case 'cafe': return 'cafe'
    case 'ice_cream': return 'sweets'
    case 'bar': case 'pub': return 'izakaya'
    case 'restaurant': case 'fast_food': return 'don'
  }
}

/** 名前・住所で検索（OpenStreetMap Nominatim。連打しない＝検索ボタン式） */
export async function searchPlaces(q: string, near: LatLng): Promise<Place[]> {
  const d = 0.05
  const url =
    `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=8&accept-language=en` +
    `&q=${encodeURIComponent(q)}&viewbox=${near.lng - d},${near.lat + d},${near.lng + d},${near.lat - d}`
  const res = await fetch(url)
  if (!res.ok) throw new Error('場所の検索に失敗しました')
  const rows = await res.json()
  /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
  return rows.map((r: any): Place => ({
    name: r.name || String(r.display_name).split(',')[0],
    lat: Number(r.lat),
    lng: Number(r.lon),
    address: r.display_name,
    genre: genreFrom(r.type),
  }))
}

/** 現在地の周辺にある飲食店（OpenStreetMap Overpass） */
export async function nearbyPlaces(center: LatLng, radius = 350): Promise<Place[]> {
  const query =
    `[out:json][timeout:15];nwr(around:${radius},${center.lat},${center.lng})` +
    `[amenity~"^(restaurant|cafe|fast_food|bar|pub|ice_cream)$"][name];out center 40;`
  const res = await fetch('https://overpass-api.de/api/interpreter', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'data=' + encodeURIComponent(query),
  })
  if (!res.ok) throw new Error('周辺の検索に失敗しました')
  const json = await res.json()
  /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
  const places: Place[] = json.elements.map((e: any) => ({
    name: e.tags.name,
    lat: e.lat ?? e.center?.lat,
    lng: e.lon ?? e.center?.lon,
    address: [e.tags['addr:housenumber'], e.tags['addr:street']].filter(Boolean).join(' ') || undefined,
    genre: genreFrom(e.tags.amenity),
  }))
  return places
    .filter((p) => p.lat && p.lng)
    .sort((a, b) => distanceM(center, a) - distanceM(center, b))
    .slice(0, 12)
}
