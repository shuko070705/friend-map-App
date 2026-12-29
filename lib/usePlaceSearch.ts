'use client'
import { useEffect, useRef, useState } from 'react'
import { NAME_RADII, NEARBY_RADII, searchPoint, searchTerm } from './placeQuery'
import { closestPlaces, type LatLng, type Place } from './places'
import { supabase } from './supabase'
import { matchesFood, NO_FOOD_FILTERS, type FoodFilters } from './food'

export class SearchLimitError extends Error {}

export async function searchPlaces(text: string, origin: LatLng, radius: number, signal: AbortSignal,
  filters: FoodFilters = NO_FOOD_FILTERS) {
  const { data } = await supabase.auth.getSession()
  if (!data.session) throw new Error('ログインが必要です')
  const response = await fetch('/api/places', {
    method: 'POST', signal, cache: 'no-store', redirect: 'error',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + data.session.access_token },
    body: JSON.stringify({ text, radius, ...searchPoint(origin), cuisines: text ? undefined : filters.cuisines }),
  })
  if (response.status === 429) throw new SearchLimitError()
  if (!response.ok) throw new Error('検索できませんでした')
  const places: Place[] = await response.json()
  return closestPlaces(places.filter(place => matchesFood(place, filters)), origin, radius)
}

export type PlaceResults = {
  origin: LatLng
  places: Place[]
  radius: number
  expanded: boolean
  pending: boolean
  error: string
}

export function usePlaceSearch() {
  const [center, setCenter] = useState<LatLng | null>(null)
  const request = useRef<AbortController | null>(null)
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

  // 検索確定時だけ、該当する店がなければ半径を広げる。
  const search = async (query: string, filters: FoodFilters) => {
    if (request.current || !center) return
    const term = searchTerm(query)
    if (term.startsWith('#')) return
    const origin = center
    const radii = term ? NAME_RADII : NEARBY_RADII
    const controller = new AbortController()
    request.current = controller
    select(null)
    try {
      for (const radius of radii) {
        const expanded = radius !== radii[0]
        const state = { origin, radius, expanded, places: [], pending: true, error: '' }
        setResults(state)
        const timeout = window.setTimeout(() => controller.abort(), 18000)
        try {
          const places = await searchPlaces(term, origin, radius, controller.signal, filters)
          if (request.current !== controller) return
          if (places.length || expanded) {
            setResults({ ...state, places, pending: false })
            return
          }
        } catch (error) {
          if (request.current === controller) {
            setResults({ ...state, pending: false, error: error instanceof SearchLimitError
              ? '周辺検索の利用上限です。時間をおいてお試しください。'
              : 'お店を検索できませんでした。時間をおいてもう一度お試しください。' })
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

  return { center, setCenter, results, selected, select, search, clear, openSuggestion }
}
