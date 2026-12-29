'use client'
import { useFriend } from '@/lib/profiles'
import { searchTerm } from '@/lib/placeQuery'
import { distanceLabel, formatMeters, type Place } from '@/lib/places'
import type { PlaceResults } from '@/lib/usePlaceSearch'
import type { FoodFilters } from '@/lib/food'
import { GENRE_EMOJI, type FilterKey, type Spot } from '@/lib/types'
import FilterBar from './FilterBar'
import GooglePlaceSearch from './GooglePlaceSearch'
import SpotSearch, { ManualOffer, SearchCredits, type SpotSearchProps } from './SpotSearch'

type Props = SpotSearchProps & {
  results: PlaceResults | null
  onPlace: (place: Place) => void
  choosing: boolean
  list: boolean
  onList: (list: boolean) => void
  filter: FilterKey
  onFood: (food: FoodFilters) => void
  onFilter: (filter: FilterKey) => void
  onSelect: (spot: Spot) => void
  emptyMessage: string
  onClear: () => void
}

export default function SpotBrowser({
  query, onSearch, onFind, center, onSuggestion, results, onPlace, choosing, list, onList,
  filter, onFilter, food, onFood, spots, onSelect, emptyMessage, onClear, onManual,
}: Props) {
  const friendOf = useFriend()
  const latest = (spot: Spot) => spot.posts[spot.posts.length - 1].postedAt
  const onlyPosted = filter !== 'all' || food.foodTags.length > 0
  const canClear = !!query || onlyPosted || food.cuisines.length > 0
  const searchLabel = onlyPosted ? '投稿済みのお店を一覧で見る'
    : query.trim() && !searchTerm(query).startsWith('#') ? 'この周辺で店名検索' : 'この周辺のお店を探す'
  const candidates = results?.places.map((place, i) => (
    <li key={i}>
      <button type="button" className="me__row" onClick={() => onPlace(place)}>
        <span className="place-pin">{i + 1}</span>
        <span className="me__detail">
          <strong>{place.name}</strong>
          <small>{distanceLabel(results.origin, place)} {place.cuisines?.join('・')} {list && place.address}</small>
        </span>
        {list && <span className="me__arrow" aria-hidden />}
      </button>
    </li>
  ))
  const range = results ? `半径${formatMeters(results.radius)}` : ''
  const offer = results && !results.pending && !results.error && !results.places.length &&
    <ManualOffer onClick={() => onManual(center ?? results.origin)} />
  const status = results && (results.error || (results.pending
    ? results.expanded ? `${range}に広げて検索中…` : '探しています…'
    : !results.places.length ? `${range}以内に候補がありません。`
    : `${results.expanded ? range + 'に拡大' : '番号のピンを選択'} ・ 候補${results.places.length}件`))

  return (
    <section className={list ? 'browse browse--list' : 'browse'} aria-label="スポットを探す">
      <div className="browse__bar">
        <SpotSearch query={query} onSearch={onSearch} onFind={onFind} spots={spots} onlyPosted={onlyPosted} food={food}
          center={center} onSuggestion={onSuggestion} onManual={onManual} pending={results?.pending} label={searchLabel} />
        <button type="button" className="browse__toggle" onClick={() => onList(!list)}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            {list ? <path d="M3 6 9 3l6 3 6-3v15l-6 3-6-3-6 3z M9 3v15m6-12v15" />
              : <path d="M3 5h1m4 0h13M3 12h1m4 0h13M3 19h1m4 0h13" />}
          </svg>
          {list ? '地図' : '一覧'}
        </button>
      </div>
      <FilterBar value={filter} onChange={onFilter} food={food} onFood={onFood} />
      {choosing && !onlyPosted && (
        <div className="area-search">
          <button type="button" disabled={!center || results?.pending} onClick={onFind}>
            {!center ? '位置を確認中…' : results ? 'この周辺で再検索' : searchLabel}
          </button>
          {results && !results.pending && !food.cuisines.length && <GooglePlaceSearch query={query} origin={results.origin} />}
          {results && <button type="button" onClick={onClear}>終了</button>}
        </div>
      )}
      {!!candidates?.length && <SearchCredits />}
      {choosing && status && !list && <p className="area-status" role="status">{status}</p>}
      {choosing && !list && offer}
      {choosing && !list && !!candidates?.length && (
        <ul className="place-strip" aria-label="検索地点に近い順のお店">{candidates}</ul>
      )}
      {list && (
        <div className="browse__results me__list">
          {results && (
            <>
              <div className="browse__summary">
                <h2>お店の候補<span>{results.places.length}件</span></h2>
                <small>{results.expanded ? `${range}に拡大・近い順` : '検索地点から近い順'}</small>
              </div>
              {!results.places.length && <p className="hint" role="status">{status}</p>}
              {offer}
              <ul className="area-results">{candidates}</ul>
            </>
          )}
          <div className="browse__summary">
            <h2 aria-live="polite">投稿済みのスポット<span>{spots.length}件</span></h2>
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
                    {!!spot.cuisines?.length && <small>{spot.cuisines.join('・')}</small>}
                    {spot.tags.length > 0 && <small>{spot.tags.join('　')}</small>}
                    {!!spot.foodTags?.length && <small>投稿者の感想　{spot.foodTags.join('・')}</small>}
                  </span>
                  <span className="me__arrow" aria-hidden />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {!results && emptyMessage && choosing && (
        <div className={list ? 'browse__empty' : 'toast'} role="status">
          {emptyMessage}
          {canClear && <button type="button" onClick={onClear}>条件をクリア</button>}
        </div>
      )}
    </section>
  )
}
