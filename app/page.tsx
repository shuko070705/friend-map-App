'use client'
import dynamic from 'next/dynamic'
import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import { sortByDistance } from '@/lib/geo'
import { deletePost, fetchSpots, setWant } from '@/lib/data'
import { useGroup } from '@/lib/profiles'
import type { FilterKey, Post, Spot } from '@/lib/types'
import AuthGate from '@/components/AuthGate'
import Onboarding from '@/components/Onboarding'
import { postedSpotCount, readStep, rememberStep } from '@/lib/onboarding'
import { matchesFilter } from '@/components/FilterBar'
import { matchesFood, NO_FOOD_FILTERS, type FoodFilters } from '@/lib/food'
import SpotBrowser from '@/components/SpotBrowser'
import BottomSheet from '@/components/BottomSheet'
import BottomNav, { type Tab } from '@/components/BottomNav'
import PostForm, { type PostTarget } from '@/components/PostForm'
import { usePlaceSearch } from '@/lib/usePlaceSearch'
import { searchTerm } from '@/lib/placeQuery'
import { distanceLabel, matchesSearch, validSpotPosition, type LatLng, type Place } from '@/lib/places'
import MyPage from '@/components/MyPage'
import FriendActivity from '@/components/FriendActivity'

// Leaflet は window を使うので SSR 無効で読み込む
const MapView = dynamic(() => import('@/components/MapView'), { ssr: false })

export default function Page() {
  return (
    <AuthGate>
      <Home />
    </AuthGate>
  )
}

function Home() {
  const { me, reload } = useGroup()
  const [step, setStep] = useState(() => readStep(me))
  const [picking, setPicking] = useState(false)
  const [postCount, setPostCount] = useState<number | null>(null)
  useEffect(() => { rememberStep(me, step) }, [me, step])
  const [tab, setTab] = useState<Tab>('map')
  const [target, setTarget] = useState<PostTarget | null>(null)
  const [manual, setManual] = useState<LatLng | null>(null)
  const places = usePlaceSearch()
  const [deleting, setDeleting] = useState(false)
  const [filter, setFilter] = useState<FilterKey>('all')
  const [food, setFood] = useState(NO_FOOD_FILTERS)
  const [query, setQuery] = useState('')
  const [list, setList] = useState(false)
  const [activity, setActivity] = useState<{ friendId?: string } | null>(null)
  const openActivity = (friendId?: string) => setActivity({ friendId })
  const [activeId, setActiveId] = useState<string | null>(null)
  const [sheetIds, setSheetIds] = useState<string[]>([])
  const [spots, setSpots] = useState<Spot[]>([])
  const [loaded, setLoaded] = useState(false)
  const [error, setError] = useState('')
  const spotRequest = useRef(0)

  const acceptSpots = useCallback((next: Spot[]) => {
    const count = postedSpotCount(next, me)
    setSpots(next)
    setPostCount(count)
    // 初めて使う端末でも投稿済みなら通常画面へ。追加投稿の途中なら進捗に戻す。
    if (count > 0) setStep(current => current === 'post' ? current : 'done')
  }, [me])

  useEffect(() => {
    const request = ++spotRequest.current
    fetchSpots()
      .then(next => { if (request === spotRequest.current) acceptSpots(next) })
      .catch(() => { if (request === spotRequest.current) setError('投稿を読み込めませんでした。') })
      .finally(() => { if (request === spotRequest.current) setLoaded(true) })
  }, [acceptSpots])

  const visible = useMemo(() => spots.filter((s) =>
    matchesFilter(s, filter, me) && matchesFood(s, food) && matchesSearch(s, query)), [spots, filter, me, food, query])
  const sheetSpots = sheetIds.map((id) => visible.find((s) => s.id === id)).filter(Boolean) as Spot[]
  const active = visible.find((s) => s.id === activeId) ?? null

  const findPlaces = () => {
    const nearby = tab === 'me' || searchTerm(query).startsWith('#')
    if (nearby) setQuery('')
    setTab('map')
    setList(false)
    setActiveId(null)
    setFilter('all')
    if (food.foodTags.length) setFood(NO_FOOD_FILTERS)
    places.search(nearby ? '' : query, food.foodTags.length ? NO_FOOD_FILTERS : food)
  }

  const changeFood = (next: FoodFilters) => {
    if (next === food) return
    setFood(next)
    setActiveId(null)
    const searching = !!places.results && !places.selected
    places.clear()
    if (searching && !next.foodTags.length) places.search(query, next)
  }

  const openPlace = (place: Place) => {
    setList(false)
    setActiveId(null)
    places.select(place)
  }

  const placeManualPin = (point: LatLng) => {
    if (deleting || target || activity || !validSpotPosition(point)) return
    places.clear()
    setList(false)
    setActiveId(null)
    setManual({ lat: point.lat, lng: point.lng })
  }

  const startPost = () => {
    if (deleting) return
    if (manual) setTarget({ manual: true, place: { ...manual, name: searchTerm(query).startsWith('#') ? '' : query.trim() } })
    else if (tab === 'map' && active) setTarget({ spot: active })
    else if (places.selected) setTarget({ place: places.selected })
    else findPlaces()
  }

  const closeSelection = () => {
    setActiveId(null)
    places.select(null)
  }

  const openFromPin = (spot: Spot) => {
    if (picking) {
      setTarget({ spot })
      return
    }
    setManual(null)
    if (places.results?.pending) places.clear()
    else places.select(null)
    setActivity(null)
    // マイページから絞り込み対象外のスポットを開くときは、カードも全件から並べる
    const matches = visible.some((s) => s.id === spot.id)
    if (!matches) { setFilter('all'); setFood(NO_FOOD_FILTERS); setQuery('') }
    setList(false)
    setTab('map')
    // 同じ座標に複数の店があっても、選んだ店を先頭にする
    const others = (matches ? visible : spots).filter((s) => s.id !== spot.id)
    setSheetIds([spot.id, ...sortByDistance(others, spot).map((s) => s.id)])
    setActiveId(spot.id)
  }

  const toggleWant = (id: string) => {
    const spot = spots.find((s) => s.id === id)
    if (!spot) return
    const on = !spot.wantedBy.includes(me)
    const apply = (turnOn: boolean) =>
      setSpots((prev) =>
        prev.map((s) =>
          s.id !== id ? s : { ...s, wantedBy: turnOn ? [...s.wantedBy, me] : s.wantedBy.filter((x) => x !== me) },
        ),
      )
    apply(on) // 先に画面を更新して、失敗したら戻す
    setWant(id, me, on).catch((e) => { apply(!on); setError(e.message) })
  }

  // 友達や所属グループが変わったら、以前の共有範囲のデータを残さない
  const refresh = async () => {
    const request = ++spotRequest.current
    setActiveId(null)
    setSpots([])
    setPostCount(null)
    setLoaded(false)
    try {
      const [, next] = await Promise.all([reload(), fetchSpots()])
      if (request !== spotRequest.current) return
      acceptSpots(next)
      setTarget(current => current && 'spot' in current && !next.some(s => s.id === current.spot.id) ? null : current)
      setError('')
    } catch (e) {
      if (request !== spotRequest.current) return
      setError('最新の情報を読み込めませんでした。ページを再読み込みしてください。')
      throw e
    } finally {
      if (request === spotRequest.current) setLoaded(true)
    }
  }

  // 別の端末での解除・除名を反映する。再取得が失敗しても古い一覧を復元しない。
  const recheck = useEffectEvent(() => {
    if (!document.hidden) void refresh().catch(() => { /* refresh でエラーを表示 */ })
  })
  useEffect(() => {
    document.addEventListener('visibilitychange', recheck)
    return () => document.removeEventListener('visibilitychange', recheck)
  }, [])

  // 編集・削除後も開拓者や写真を再計算し、最後の投稿が消えたらシートを閉じる
  const afterPost = async (spotId: string, cleaned: boolean) => {
    const request = ++spotRequest.current
    setManual(null)
    places.clear()
    try {
      const next = await fetchSpots()
      if (request !== spotRequest.current) return
      acceptSpots(next)
      setError(cleaned ? '' : '投稿は更新しましたが、古い写真のファイルを削除できませんでした。')
      setFilter('all')
      setFood(NO_FOOD_FILTERS)
      setQuery('')
      setList(false)
      const spot = next.find((s) => s.id === spotId)
      if (spot && !picking) {
        const others = next.filter((s) => s.id !== spot.id)
        setSheetIds([spot.id, ...sortByDistance(others, spot).map((s) => s.id)])
        setActiveId(spot.id)
      } else {
        setActiveId(null)
      }
    } catch {
      if (request !== spotRequest.current) return
      setSpots([])
      setPostCount(null)
      setActiveId(null)
      setError('変更は保存しました。最新の情報を表示するには再読み込みしてください。')
    } finally {
      if (request === spotRequest.current) setLoaded(true)
      setTarget(null)
      setPicking(false)
      setTab('map')
    }
  }

  const removePost = async (spot: Spot, post: Post) => {
    if (deleting || !confirm(`「${spot.name}」の自分の投稿を削除しますか？ この操作は元に戻せません。`)) return
    setDeleting(true)
    try {
      const cleaned = await deletePost(post, me)
      await afterPost(spot.id, cleaned)
    } catch (e) {
      setError(e instanceof Error ? e.message : '投稿を削除できませんでした。')
    } finally {
      setDeleting(false)
    }
  }

  const cancelPost = () => {
    setTarget(null)
    setManual(null)
    if (!picking) return
    places.clear()
    setQuery('')
    setList(false)
    setFilter('all')
    setFood(NO_FOOD_FILTERS)
    setPicking(false)
  }

  if (step !== 'done' && !picking) {
    return <Onboarding step={step} onStep={setStep} loaded={loaded} count={postCount}
      error={error} retry={refresh} onAdd={() => setPicking(true)} />
  }

  const emptyMessage = !loaded ? '読み込み中…'
    : visible.length || error ? ''
    : query.trim() ? (list ? 'この条件で投稿済みのスポットはありません' : '')
    : filter === 'wanted' ? '「行きたい！」を押したスポットがここに出ます'
    : filter !== 'all' || food.cuisines.length || food.foodTags.length ? '条件に合うスポットがありません'
    : 'お店を探してピンを選ぶと、最初の投稿ができます'

  return (
    <main className="app">
      {tab === 'map' ? (
        <>
          <div className={list ? 'map-layer--hidden' : undefined}>
            <MapView spots={visible} activeId={activeId} onSelect={openFromPin} onBackgroundTap={closeSelection}
              manual={manual} onManual={placeManualPin}
              center={places.center} onCenter={places.setCenter} results={places.results} selected={places.selected} onPlace={openPlace}
              onLocate={places.clear} />
          </div>
          {manual ? (
            <section className="sheet place-preview manual-preview" aria-label="お店の位置を確認">
              <div>
                <h2>お店の位置を確認</h2>
                <p>地図をタップして位置を修正できます</p>
              </div>
              <button type="button" className="sheet__post" aria-haspopup="dialog" onClick={startPost}>この場所にお店を追加</button>
              <button type="button" className="link" onClick={cancelPost}>キャンセル</button>
            </section>
          ) : <SpotBrowser
            query={query}
            onManual={placeManualPin}
            center={places.center}
            onSuggestion={(item, origin) => {
              setQuery(item.name)
              if ('id' in item) {
                places.clear()
                openFromPin(item)
              } else {
                setList(false)
                setActiveId(null)
                places.openSuggestion(item, origin)
              }
            }}
            onSearch={(value) => { setQuery(value); setActiveId(null); places.clear() }}
            onFind={filter !== 'all' || food.foodTags.length ? () => { closeSelection(); setList(true) } : findPlaces}
            results={places.results}
            onPlace={openPlace}
            choosing={!active && !places.selected}
            list={list}
            onList={(show) => { setList(show); closeSelection() }}
            filter={filter}
            food={food}
            onFood={changeFood}
            onFilter={(f) => { setFilter(f); setActiveId(null); places.clear() }}
            onClear={() => { setQuery(''); setFilter('all'); setFood(NO_FOOD_FILTERS); setActiveId(null); places.clear() }}
            spots={visible}
            onSelect={openFromPin}
            emptyMessage={emptyMessage}
          />}
          {error && <p className="toast toast--error" role="alert">{error}</p>}
          {!picking && !manual && !list && !active && !places.selected && !places.results?.places.length && (
            <button type="button" className="feed-open" onClick={() => openActivity()} aria-haspopup="dialog">
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <rect x="3" y="4" width="18" height="16" rx="3" />
                <path d="M7 9h3v3H7zM14 9h3m-3 3h3M7 16h10" />
              </svg>
              友達の新着
            </button>
          )}
          {places.selected && places.results && (
            <section className="sheet place-preview" aria-label="選んだお店">
              <div>
                <h2>{places.selected.name}</h2>
                <p>検索地点から{distanceLabel(places.results.origin, places.selected)}</p>
                {places.selected.address && <p>{places.selected.address}</p>}
              </div>
              <button type="button" className="sheet__close" onClick={closeSelection} aria-label="閉じる">✕</button>
              <button type="button" className="sheet__post" aria-haspopup="dialog" onClick={startPost}>＋ ここに投稿</button>
            </section>
          )}
          {active && (
            <BottomSheet
              spots={sheetSpots}
              activeId={active.id}
              onActiveChange={setActiveId}
              onClose={() => setActiveId(null)}
              onToggleWant={toggleWant}
              onProfile={openActivity}
              onPost={startPost}
              onEdit={(spot, post) => setTarget({ spot, post })}
              onDelete={removePost}
              deleting={deleting}
            />
          )}
        </>
      ) : (
        <MyPage spots={spots} loaded={loaded} error={error} onSelect={openFromPin} onChanged={refresh} onActivity={openActivity} />
      )}
      {target && <PostForm spots={spots} target={target} onCancel={cancelPost} onPosted={afterPost} />}
      {activity && (
        <FriendActivity friendId={activity.friendId} spots={spots} loaded={loaded} error={error}
          onSelect={openFromPin} onRefresh={refresh} onClose={() => setActivity(null)} />
      )}
      {picking ? (
        <nav className="nav intro-picker" aria-label="初回投稿">
          <button type="button" className="link" onClick={cancelPost}>‹ 戻る</button>
          <span>店名で検索、または地図を長押し<br />PCでは右クリックで追加できます</span>
        </nav>
      ) : <BottomNav tab={tab} selected={!!manual || !!active || !!places.selected} onPost={startPost} onChange={(next) => {
        setManual(null)
        if (next === 'me') { setActiveId(null); places.clear() }
        if (next === 'map') setList(false)
        setTab(next)
      }} />}
    </main>
  )
}
