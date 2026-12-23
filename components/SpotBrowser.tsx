'use client'
import { useFriend } from '@/lib/profiles'
import { GENRE_EMOJI, type FilterKey, type Genre, type Spot } from '@/lib/types'
import FilterBar from './FilterBar'

const genreNames: Record<Genre, string> = {
  ramen: 'ラーメン', izakaya: '居酒屋 飲み', cafe: 'カフェ', don: 'ごはん 丼', sweets: 'スイーツ',
}

const normalize = (value: string) => value.normalize('NFKC').toLowerCase()

export function matchesSearch(spot: Spot, query: string) {
  if (!query.trim()) return true
  const text = normalize([spot.name, genreNames[spot.genre], spot.genre, ...spot.tags].join(' '))
  return normalize(query).trim().split(/\s+/).every((word) => text.includes(word))
}

type Props = {
  query: string
  onSearch: (query: string) => void
  list: boolean
  onList: (list: boolean) => void
  filter: FilterKey
  onFilter: (filter: FilterKey) => void
  spots: Spot[]
  onSelect: (spot: Spot) => void
  emptyMessage: string
  onClear: () => void
}

export default function SpotBrowser({
  query, onSearch, list, onList, filter, onFilter, spots, onSelect, emptyMessage, onClear,
}: Props) {
  const friendOf = useFriend()
  const latest = (spot: Spot) => spot.posts[spot.posts.length - 1].postedAt
  const canClear = !!query || filter !== 'all'

  return (
    <section className={list ? 'browse browse--list' : 'browse'} aria-label="スポットを探す">
      <div className="browse__bar">
        <form role="search" className="browse__search" onSubmit={(e) => {
          e.preventDefault()
          e.currentTarget.querySelector('input')?.blur()
          onList(true)
        }}>
          <label htmlFor="spot-search" className="sr-only">店名・ジャンル・タグで検索</label>
          <button type="submit" aria-label="検索結果を一覧で見る">
            <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10" cy="10" r="6.5"/><path d="m15 15 6 6"/></svg>
          </button>
          <input id="spot-search" type="search" autoComplete="off" value={query}
            placeholder="店名・ジャンル・タグ" onChange={(e) => onSearch(e.target.value)} />
          {query && <button type="button" aria-label="検索をクリア" onClick={() => onSearch('')}>✕</button>}
        </form>
        <button type="button" className="browse__toggle" onClick={() => onList(!list)}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            {list ? <path d="M3 6 9 3l6 3 6-3v15l-6 3-6-3-6 3z M9 3v15m6-12v15" />
              : <path d="M3 5h1m4 0h13M3 12h1m4 0h13M3 19h1m4 0h13" />}
          </svg>
          {list ? '地図' : '一覧'}
        </button>
      </div>
      <FilterBar value={filter} onChange={onFilter} />
      {list && (
        <div className="browse__results me__list">
          <div className="browse__summary">
            <h2 aria-live="polite">スポット<span>{spots.length}件</span></h2>
            {spots.length > 0 && <small>新しい投稿順</small>}
          </div>
          <ul>
            {[...spots].sort((a, b) => latest(b).localeCompare(latest(a))).map((spot) => (
              <li key={spot.id}>
                <button className="me__row" type="button" onClick={() => onSelect(spot)}>
                  <span className="me__genre">{GENRE_EMOJI[spot.genre]}</span>
                  <span className="me__detail">
                    <strong>{spot.name}</strong>
                    <small>予算 〜${spot.budgetMax} ・ 👑 {friendOf(spot.posts[0].friendId).name}が開拓</small>
                    {spot.tags.length > 0 && <small>{spot.tags.join('　')}</small>}
                  </span>
                  <span className="me__arrow" aria-hidden />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {emptyMessage && (
        <div className={list ? 'browse__empty' : 'toast'} role="status">
          {emptyMessage}
          {canClear && <button type="button" onClick={onClear}>条件をクリア</button>}
        </div>
      )}
    </section>
  )
}
