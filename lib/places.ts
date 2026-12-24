import { distanceM } from './geo'
import type { Genre, Spot } from './types'

export type Place = { name: string; lat: number; lng: number; address?: string; genre?: Genre }
export type LatLng = { lat: number; lng: number }
export const NAME_RADII = [5000, 20000] as const
export const NEARBY_RADII = [350, 1500] as const

const genreNames: Record<Genre, string> = {
  ramen: 'ラーメン', izakaya: '居酒屋 飲み', cafe: 'カフェ', don: 'ごはん 丼', sweets: 'スイーツ',
}

const normalize = (value: string) => value.normalize('NFKC').toLowerCase()
  .replace(/[ぁ-ゖ]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0x60))

export function matchesSearch(spot: Spot | Place, query: string) {
  if (!query.trim()) return true
  const extra = 'tags' in spot ? spot.tags.join(' ') : spot.address
  const text = normalize([spot.name, spot.genre && genreNames[spot.genre], spot.genre, extra].join(' '))
  return normalize(query).trim().split(/\s+/).every((word) => text.includes(word))
}

// 読み込み済みの投稿と、検索欄を開いたときだけ読み込む大学周辺の店舗を使う。
export async function loadCampusPlaces(): Promise<Place[]> {
  const { default: data } = await import('./campusPlaces.json')
  return data.places.map(({ kind, ...place }) => ({ ...place, genre: genreFrom(kind) }))
}

export function suggestPlaces(spots: Spot[], campus: Place[], query: string, origin: LatLng) {
  const term = normalize(query).trim()
  if (!term) return []
  // spots は地図と同じ絞り込み済みの投稿。同じ店の候補は投稿のほうを残す。
  const nearby = campus.filter((place) => matchesSearch(place, term))
  const ranked = [...spots, ...nearby]
    .map((place) => {
      const name = normalize(place.name)
      const rank = name === term ? 0 : name.startsWith(term) ? 1 : name.includes(term) ? 2 : 3
      return { place, rank, meters: distanceM(origin, place) }
    })
    .sort((a, b) => a.rank - b.rank || a.meters - b.meters)
  const suggestions = []
  for (const item of ranked) {
    if (!('id' in item.place) && findSpotCandidate(spots, item.place)) continue
    suggestions.push(item)
    if (suggestions.length === 5) break
  }
  return suggestions
}

export function distanceLabel(from: LatLng, to: LatLng) {
  return formatMeters(distanceM(from, to))
}

export function formatMeters(meters: number) {
  return meters < 1000 ? `${Math.round(meters)} m` : `${Number((meters / 1000).toFixed(1))} km`
}

// 緯度によって経度1度の長さが変わる。円を囲む範囲で取得し、正確な距離で絞る。
export function searchBounds(center: LatLng, radius: number) {
  const lat = radius / 111000
  const lng = lat / Math.max(0.001, Math.cos(center.lat * Math.PI / 180))
  return {
    west: Math.max(-180, center.lng - lng), east: Math.min(180, center.lng + lng),
    north: Math.min(90, center.lat + lat), south: Math.max(-90, center.lat - lat),
  }
}

function closestPlaces(places: Place[], origin: LatLng, radius: number) {
  return places
    .map((place) => ({ place, meters: distanceM(origin, place) }))
    .filter(({ place, meters }) => place.name && meters <= radius)
    .sort((a, b) => a.meters - b.meters)
    .slice(0, 12)
    .map(({ place }) => place)
}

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
    case 'ramen': return 'ramen'
    case 'cafe': return 'cafe'
    case 'ice_cream': return 'sweets'
    case 'bar': case 'pub': return 'izakaya'
    case 'restaurant': case 'fast_food': return 'don'
  }
}

/** 名前・住所で検索（OpenStreetMap Nominatim。連打しない＝検索ボタン式） */
export async function searchPlaces(q: string, near: LatLng, signal?: AbortSignal, radius: number = NAME_RADII[0]): Promise<Place[]> {
  const { west, north, east, south } = searchBounds(near, radius)
  const url =
    `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=40&accept-language=en&bounded=1` +
    `&q=${encodeURIComponent(q)}&viewbox=${west},${north},${east},${south}`
  const res = await fetch(url, { signal })
  if (!res.ok) throw new Error('場所の検索に失敗しました')
  const rows: { name?: string; display_name: string; lat: string; lon: string; type: string }[] = await res.json()
  const places = rows.map((r): Place => ({
    name: r.name || String(r.display_name).split(',')[0],
    lat: Number(r.lat),
    lng: Number(r.lon),
    address: r.display_name,
    genre: genreFrom(r.type),
  }))
  return closestPlaces(places, near, radius)
}

/** 現在地の周辺にある飲食店（OpenStreetMap Overpass） */
export async function nearbyPlaces(center: LatLng, radius: number = NEARBY_RADII[0], signal?: AbortSignal): Promise<Place[]> {
  const query =
    `[out:json][timeout:15];nwr(around:${radius},${center.lat},${center.lng})` +
    `[amenity~"^(restaurant|cafe|fast_food|bar|pub|ice_cream)$"][name];out center 200;`
  const res = await fetch('https://overpass-api.de/api/interpreter', {
    method: 'POST',
    signal,
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'data=' + encodeURIComponent(query),
  })
  if (!res.ok) throw new Error('周辺の検索に失敗しました')
  type Element = { tags: Record<string, string>; lat?: number; lon?: number; center?: { lat: number; lon: number } }
  const json: { elements: Element[]; remark?: string } = await res.json()
  if (json.remark) throw new Error('周辺の検索を完了できませんでした')
  const places: Place[] = []
  for (const e of json.elements) {
    const lat = e.lat ?? e.center?.lat
    const lng = e.lon ?? e.center?.lon
    if (lat == null || lng == null || !e.tags?.name) continue
    places.push({
      name: e.tags.name, lat, lng,
      address: [e.tags['addr:housenumber'], e.tags['addr:street']].filter(Boolean).join(' ') || undefined,
      genre: genreFrom(e.tags.amenity),
    })
  }
  return closestPlaces(places, center, radius)
}
