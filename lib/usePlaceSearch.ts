'use client'
import { useEffect, useRef, useState } from 'react'
import { CAMPUS_CENTER } from './dummyData'
import { NAME_RADII, NEARBY_RADII, nearbyPlaces, searchPlaces, type LatLng, type Place } from './places'

export type PlaceResults = {
  origin: LatLng
  places: Place[]
  radius: number
  expanded: boolean
  pending: boolean
  error: string
}

export function usePlaceSearch() {
  const center = useRef<LatLng>({ lat: CAMPUS_CENTER[0], lng: CAMPUS_CENTER[1] })
  const request = useRef<AbortController | null>(null)
  const lastNameSearch = useRef(0)
  const [results, setResults] = useState<PlaceResults | null>(null)
  const [selected, select] = useState<Place | null>(null)

  useEffect(() => () => {
    request.current?.abort()
    request.current = null
  }, [])

  const clear = () => {
    request.current?.abort()
    request.current = null
    setResults(null)
    select(null)
  }

  const openSuggestion = (place: Place, origin: LatLng) => {
    clear()
    setResults({ origin, places: [place], radius: NAME_RADII[0], expanded: false, pending: false, error: '' })
    select(place)
  }

  // 入力中や地図の移動中は外部に検索を送らない。
  const search = async (query: string) => {
    if (request.current) return
    const term = query.trim()
    const origin = center.current
    const radii = term ? NAME_RADII : NEARBY_RADII
    const controller = new AbortController()
    request.current = controller
    select(null)
    try {
      for (const radius of radii) {
        const expanded = radius !== radii[0]
        const state = { origin, radius, expanded, places: [], pending: true, error: '' }
        setResults(state)
        if (term) {
          // 範囲を広げるときも Nominatim への問い合わせは1秒以上あける。
          const wait = lastNameSearch.current + 1100 - Date.now()
          if (wait > 0) await new Promise((resolve) => window.setTimeout(resolve, wait))
          if (controller.signal.aborted) return
          lastNameSearch.current = Date.now()
        }
        const timeout = window.setTimeout(() => controller.abort(), 18000)
        try {
          const places = term
            ? await searchPlaces(term, origin, controller.signal, radius)
            : await nearbyPlaces(origin, radius, controller.signal)
          if (request.current !== controller) return
          if (places.length || expanded) {
            setResults({ ...state, places, pending: false })
            return
          }
        } catch {
          if (request.current === controller) {
            setResults({ ...state, pending: false, error: 'お店を検索できませんでした。時間をおいてもう一度お試しください。' })
          }
          return
        } finally {
          window.clearTimeout(timeout)
        }
      }
    } finally {
      if (request.current === controller) request.current = null
    }
  }

  return { center, results, selected, select, search, clear, openSuggestion }
}
