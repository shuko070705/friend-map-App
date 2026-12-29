import Fuse from 'fuse.js'
import { foodAliases, type Cuisine } from './food'
import { NAME_RADII, searchTerm } from './placeQuery'
import { distanceM } from './geo'
import type { Genre, Spot } from './types'
export { NAME_RADII, NEARBY_RADII } from './placeQuery'

export type Place = { name: string; lat: number; lng: number; address?: string; genre?: Genre; cuisines?: Cuisine[] }
export type LatLng = { lat: number; lng: number }

const genreNames: Record<Genre, string> = {
  ramen: 'ラーメン', izakaya: '居酒屋 飲み', cafe: 'カフェ', don: 'ごはん 丼', sweets: 'スイーツ',
}

const normalize = (value: string) => searchTerm(value)
  .replace(/[ぁ-ゖ]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0x60))

const compact = (name: string) => normalize(name).replace(/[\s'’・.-]/g, '')
const fuzzy = (key: string, name: string) =>
  key.length >= 4 && Fuse.match(key, name, { threshold: 0.28, ignoreLocation: true }).isMatch

export function matchesSearch(spot: Spot | Place, query: string) {
  if (!query.trim()) return true
  const extra = 'tags' in spot ? spot.tags.join(' ') : spot.address
  const labels = [...(spot.cuisines ?? []), ...('foodTags' in spot ? spot.foodTags ?? [] : [])]
  const text = normalize([spot.name, spot.genre && genreNames[spot.genre], spot.genre, extra,
    ...labels.flatMap(label => [label, foodAliases[label]])].join(' '))
  const term = normalize(query).replace(/^#/, '')
  if (!term) return false
  if (term.split(' ').every((word) => text.includes(word))) return true
  const key = compact(term)
  const name = compact(spot.name)
  return !!key && (name.includes(key) || fuzzy(key, name))
}

// 読み込み済みの投稿と、検索欄を開いたときだけ読み込む大学周辺の店舗を使う。
export async function loadCampusPlaces(): Promise<Place[]> {
  const { default: data } = await import('./campusPlaces.json')
  return data.places.map(({ kind, ...place }) => ({ ...place, genre: genreFrom(kind) }))
}

export function nearCampus({ lat, lng }: LatLng) {
  return lat >= 44.88 && lat <= 45.07 && lng >= -93.37 && lng <= -93.10
}

export function suggestPlaces(spots: Spot[], campus: Place[], query: string, origin: LatLng, remote: Place[] = []) {
  const term = compact(query)
  if (!term) return []
  // spots は投稿の公開範囲・フィルター・検索語で絞り込み済み。
  const local = campus.filter((place) => distanceM(origin, place) <= NAME_RADII[0] && matchesSearch(place, query))
  const ranked = [...spots, ...local, ...remote]
    .map((place) => {
      const name = compact(place.name)
      const rank = name === term ? 0 : name.startsWith(term) ? 1 : name.includes(term) ? 2
        : fuzzy(term, name) ? 3 : 4
      return { place, rank, meters: distanceM(origin, place) }
    })
    .filter(({ meters }) => meters <= NAME_RADII[0])
    .sort((a, b) => a.rank - b.rank || a.meters - b.meters)
  const suggestions: typeof ranked = []
  for (const item of ranked) {
    const index = suggestions.findIndex(({ place }) => samePlace(place, item.place))
    if (index < 0) suggestions.push(item)
    else if ('id' in item.place) suggestions[index] = item
  }
  return suggestions.slice(0, 5)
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

const SAME_SPOT_METERS = 40
function samePlace(a: Place, b: Place) {
  return distanceM(a, b) <= SAME_SPOT_METERS && compact(a.name) === compact(b.name)
}

export function closestPlaces(places: Place[], origin: LatLng, radius: number) {
  return places
    .map((place) => ({ place, meters: distanceM(origin, place) }))
    .filter(({ place, meters }) => place.name && meters <= radius)
    .sort((a, b) => a.meters - b.meters)
    .filter((item, i, all) => !all.slice(0, i).some(({ place }) => samePlace(item.place, place)))
    .slice(0, 12)
    .map(({ place }) => place)
}

export function validSpotPosition({ lat, lng }: LatLng) {
  return Number.isFinite(lat) && Math.abs(lat) <= 90 && Number.isFinite(lng) && Math.abs(lng) <= 180
}

export function validSpotName(value: string) {
  return !!value.trim() && [...value].length <= 150 && !/\p{Cc}/u.test(value)
}

// 閲覧可能な投稿のある店舗のみ。手入力の場合は表記ゆれも候補にし、統合はしない。
export function findSpotCandidates(spots: Spot[], place: Place, manual = false) {
  const key = compact(place.name)
  if (!key) return []
  return spots
    .filter(s => {
      if (!s.posts.length || distanceM(s, place) > SAME_SPOT_METERS) return false
      const name = compact(s.name)
      return key === name || (manual && (fuzzy(key, name) || fuzzy(name, key)))
    })
    .sort((a, b) => distanceM(a, place) - distanceM(b, place))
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
