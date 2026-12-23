import type { Spot } from './types'

export function distanceM(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const R = 6371000, rad = Math.PI / 180
  const dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(h))
}

/** 基準スポットに近い順（基準自身が先頭） */
export function sortByDistance(spots: Spot[], origin: Spot) {
  return [...spots].sort((x, y) => distanceM(origin, x) - distanceM(origin, y))
}
