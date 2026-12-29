'use client'
import { useEffect, useMemo, useRef, useState } from 'react'
import { formatMeters, loadCampusPlaces, nearCampus, suggestPlaces, type LatLng, type Place } from '@/lib/places'
import { MAX_QUERY, NAME_RADII, searchTerm } from '@/lib/placeQuery'
import { searchPlaces, SearchLimitError } from '@/lib/usePlaceSearch'
import { GENRE_EMOJI, type Spot } from '@/lib/types'
import { matchesFood, type FoodFilters } from '@/lib/food'

export function SearchCredits() {
  return (
    <small className="search-credits">
      <a href="https://www.geoapify.com/" target="_blank" rel="noopener noreferrer">Powered by Geoapify</a>
      {' · '}
      <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">© OpenStreetMap contributors</a>
    </small>
  )
}

type Remote = { term: string; origin: LatLng; places: Place[]; error?: string }

export function ManualOffer({ onClick }: { onClick: () => void }) {
  return (
    <div className="manual-offer">
      <span>お店が見つかりませんか？</span>
      <button type="button" className="link" onClick={onClick}>マップから手動で追加する</button>
    </div>
  )
}

export type SpotSearchProps = {
  query: string
  spots: Spot[]
  food: FoodFilters
  center: LatLng | null
  onSearch: (query: string) => void
  onFind: () => void
  onManual: (point: LatLng) => void
  onSuggestion: (item: Spot | Place, origin: LatLng) => void
}

export default function SpotSearch({
  query, spots, food, center, onSearch, onFind, onSuggestion, pending, label, onlyPosted, onManual,
}: SpotSearchProps & { pending?: boolean; label: string; onlyPosted: boolean }) {
  const input = useRef<HTMLInputElement>(null)
  const [focused, setFocused] = useState(false)
  const [composing, setComposing] = useState(false)
  const [campus, setCampus] = useState<Place[] | null>(null)
  const [remote, setRemote] = useState<Remote | null>(null)
  const [active, setActive] = useState(-1)
  const origin = focused ? center : null
  const term = searchTerm(query)
  const open = focused && !!term
  const localOnly = onlyPosted || term.startsWith('#')
  const useCampus = !!origin && !localOnly && nearCampus(origin)
  const lookup = open && !localOnly && !composing && term.length >= 2
  const current = lookup && remote?.term === term && remote.origin === origin ? remote : null

  useEffect(() => {
    if (useCampus && !campus) loadCampusPlaces().then(setCampus).catch(() => setCampus([]))
  }, [useCampus, campus])

  useEffect(() => {
    if (!lookup || !origin) return
    const controller = new AbortController()
    const timer = window.setTimeout(async () => {
      try {
        const places = await searchPlaces(term, origin, NAME_RADII[0], controller.signal)
        if (!controller.signal.aborted) setRemote({ term, origin, places })
      } catch (error) {
        if (!controller.signal.aborted) setRemote({ term, origin, places: [],
          error: error instanceof SearchLimitError ? '周辺検索は利用上限です' : '外部の候補を取得できません' })
      }
    }, 400)
    return () => { window.clearTimeout(timer); controller.abort() }
  }, [lookup, origin, term])

  const items = useMemo(() => origin
    ? suggestPlaces(spots, useCampus && !food.cuisines.length ? campus ?? [] : [], query, origin,
      current?.places.filter(place => matchesFood(place, food)))
    : [], [spots, useCampus, campus, query, origin, current, food])
  const activeId = items[active] ? `suggestion-${active}` : undefined
  const close = () => {
    setFocused(false)
    setComposing(false)
    setActive(-1)
  }
  const pick = (item: Spot | Place) => {
    if (!origin) return
    close()
    input.current?.blur()
    onSuggestion(item, origin)
  }

  useEffect(() => {
    if (activeId) document.getElementById(activeId)?.scrollIntoView({ block: 'nearest' })
  }, [activeId])

  return (
    <form role="search" className="browse__search"
      onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) close() }}
      onSubmit={(e) => {
        e.preventDefault()
        close()
        input.current?.blur()
        if (center && !term.startsWith('#')) onFind()
      }}>
      <label htmlFor="spot-search" className="sr-only">店名・ジャンル・タグで検索</label>
      <button type="submit" disabled={pending || !center || term.startsWith('#')} aria-label={label}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10" cy="10" r="6.5"/><path d="m15 15 6 6"/></svg>
      </button>
      <input ref={input} id="spot-search" type="search" maxLength={MAX_QUERY} autoComplete="off" enterKeyHint="search"
        aria-describedby="search-privacy"
        role="combobox" aria-autocomplete="list" aria-expanded={open} aria-activedescendant={activeId}
        aria-controls={open ? 'spot-suggestions' : undefined} placeholder="店名・ジャンル・タグ" value={query}
        onFocus={() => setFocused(true)} onClick={() => setFocused(true)}
        onCompositionStart={() => setComposing(true)} onCompositionEnd={() => setComposing(false)}
        onChange={(e) => {
          setFocused(true)
          setActive(-1)
          onSearch(e.target.value)
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || e.keyCode === 229) return
          if (open && e.key === 'Escape') {
            e.preventDefault()
            close()
          } else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && items.length) {
            e.preventDefault()
            const next = e.key === 'ArrowDown' ? active + 1 : active < 1 ? items.length - 1 : active - 1
            setActive(next % items.length)
          } else if (e.key === 'Enter' && items[active]) {
            e.preventDefault()
            pick(items[active].place)
          }
        }} />
      {query && <button type="button" aria-label="検索をクリア" onClick={() => {
        setActive(-1)
        onSearch('')
        input.current?.focus()
      }}>✕</button>}
      <small id="search-privacy" className={focused && !open ? 'search-privacy' : 'sr-only'}>
        周辺検索では入力中の検索語と地図中心の概算位置をGeoapifyに送ります。#で始まるタグは端末内で検索します。
        地図を長押し（PCは右クリック）するとお店を追加できます。
      </small>
      {open && (
        <div className="suggestions" onMouseDown={(e) => e.preventDefault()}>
          <div className="suggestions__header">
            <span role="status">{!center ? '位置を確認中…' : localOnly ? `投稿済みの候補 ${items.length}件`
              : current?.error || (lookup && !current ? '周辺を検索中…'
                : items.length ? `5 km以内の候補 ${items.length}件`
                : term.length < 2 ? '周辺検索は2文字から' : '5 km以内に候補がありません')}</span>
            {!localOnly && <SearchCredits />}
            {!localOnly && <span>入力中の検索語と地図中心の概算位置をGeoapifyに送ります。</span>}
          </div>
          <ul key={query} id="spot-suggestions" role="listbox" aria-label="お店の検索候補">
            {items.map(({ place, meters }, index) => (
              <li key={'id' in place ? place.id : `${place.name}-${place.lat}-${place.lng}`} role="presentation">
                <button type="button" role="option" id={`suggestion-${index}`} aria-selected={active === index}
                  tabIndex={-1} className="me__row" onClick={() => pick(place)}>
                  <span aria-hidden>{place.genre ? GENRE_EMOJI[place.genre] : '📍'}</span>
                  <span className="me__detail">
                    <strong>{place.name}</strong>
                    <small>{formatMeters(meters)} ・ {'id' in place ? '投稿済み' : place.address || '周辺のお店'}</small>
                  </span>
                  <span aria-hidden>{active === index ? '✓' : '›'}</span>
                </button>
              </li>
            ))}
          </ul>
          {current && !current.error && !items.length && <ManualOffer onClick={() => onManual(current.origin)} />}
          {!term.startsWith('#') && <button type="submit" className="suggestions__find" disabled={!center || pending}>
            {onlyPosted ? label : 'このキーワードで周辺を検索'}
          </button>}
        </div>
      )}
    </form>
  )
}
