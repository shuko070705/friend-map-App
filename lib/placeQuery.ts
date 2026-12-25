import type { LatLng } from './places'

export const NAME_RADII = [5000, 20000] as const
export const NEARBY_RADII = [350, 1500] as const
export const MAX_QUERY = 80

// 端末の正確な座標は距離の最終判定だけに使う。
export function searchPoint({ lat, lng }: LatLng) {
  return { lat: Number(lat.toFixed(3)), lng: Number(lng.toFixed(3)) }
}

export function searchTerm(value: string) {
  return value.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase()
}
