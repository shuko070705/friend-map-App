'use client'
import { useEffect, useMemo, useRef, useState } from 'react'
import { formatMeters, loadCampusPlaces, suggestPlaces, type LatLng, type Place } from '@/lib/places'
import { GENRE_EMOJI, type Spot } from '@/lib/types'

export type SpotSearchProps = {
  query: string
  spots: Spot[]
  getCenter: () => LatLng
  onSearch: (query: string) => void
  onFind: () => void
  onSuggestion: (item: Spot | Place, origin: LatLng) => void
}

export default function SpotSearch({
  query, spots, getCenter, onSearch, onFind, onSuggestion, pending, label, onlyPosted,
}: SpotSearchProps & { pending?: boolean; label: string; onlyPosted: boolean }) {
  const input = useRef<HTMLInputElement>(null)
  const [origin, setOrigin] = useState<LatLng | null>(null)
  const [campus, setCampus] = useState<Place[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [active, setActive] = useState(-1)
  const open = !!origin && !!query.trim()
  const items = useMemo(() => origin ? suggestPlaces(spots, onlyPosted ? [] : campus ?? [], query, origin) : [],
    [spots, campus, onlyPosted, query, origin])
  const activeId = items[active] ? `suggestion-${active}` : undefined

  const start = () => {
    setOrigin(getCenter())
    if (!onlyPosted && !campus) {
      setFailed(false)
      loadCampusPlaces().then(setCampus).catch(() => setFailed(true))
    }
  }
  const close = () => {
    setOrigin(null)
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
        onFind()
      }}>
      <label htmlFor="spot-search" className="sr-only">店名・ジャンル・タグで検索</label>
      <button type="submit" disabled={pending} aria-label={label}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10" cy="10" r="6.5"/><path d="m15 15 6 6"/></svg>
      </button>
      <input ref={input} id="spot-search" type="search" autoComplete="off" enterKeyHint="search"
        role="combobox" aria-autocomplete="list" aria-expanded={open} aria-activedescendant={activeId}
        aria-controls={open ? 'spot-suggestions' : undefined} placeholder="店名・ジャンル・タグ" value={query}
        onFocus={start} onClick={() => { if (!origin) start() }}
        onChange={(e) => {
          if (!origin) start()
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
      {open && (
        <div className="suggestions" onMouseDown={(e) => e.preventDefault()}>
          <div className="suggestions__header">
            <span role="status">{onlyPosted ? `絞り込み中の候補 ${items.length}件`
              : failed ? '投稿済みのみ表示中' : !campus ? '候補を読み込み中…'
              : items.length ? `検索候補 ${items.length}件` : '一致する候補がありません'}</span>
            <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">© OpenStreetMap</a>
          </div>
          <ul key={query} id="spot-suggestions" role="listbox" aria-label="お店の検索候補">
            {items.map(({ place, meters }, index) => (
              <li key={'id' in place ? place.id : `${place.name}-${place.lat}-${place.lng}`} role="presentation">
                <button type="button" role="option" id={`suggestion-${index}`} aria-selected={active === index}
                  tabIndex={-1} className="me__row" onClick={() => pick(place)}>
                  <span aria-hidden>{place.genre ? GENRE_EMOJI[place.genre] : '📍'}</span>
                  <span className="me__detail">
                    <strong>{place.name}</strong>
                    <small>{formatMeters(meters)} ・ {'id' in place ? '投稿済み' : place.address || '大学周辺のお店'}</small>
                  </span>
                  <span aria-hidden>{active === index ? '✓' : '›'}</span>
                </button>
              </li>
            ))}
          </ul>
          <button type="submit" className="suggestions__find" disabled={pending}>このキーワードで周辺を検索</button>
        </div>
      )}
    </form>
  )
}
