'use client'
import dynamic from 'next/dynamic'
import { useEffect, useMemo, useState } from 'react'
import { sortByDistance } from '@/lib/geo'
import { deletePost, fetchSpots, setWant } from '@/lib/data'
import { useGroup } from '@/lib/profiles'
import type { FilterKey, Post, Spot } from '@/lib/types'
import AuthGate from '@/components/AuthGate'
import { matchesFilter } from '@/components/FilterBar'
import SpotBrowser, { matchesSearch } from '@/components/SpotBrowser'
import BottomSheet from '@/components/BottomSheet'
import BottomNav, { type Tab } from '@/components/BottomNav'
import PostForm from '@/components/PostForm'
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
  const [tab, setTab] = useState<Tab>('map')
  const [editing, setEditing] = useState<{ spot: Spot; post: Post } | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [filter, setFilter] = useState<FilterKey>('all')
  const [query, setQuery] = useState('')
  const [list, setList] = useState(false)
  const [activity, setActivity] = useState<{ friendId?: string } | null>(null)
  const openActivity = (friendId?: string) => setActivity({ friendId })
  const [activeId, setActiveId] = useState<string | null>(null)
  const [sheetIds, setSheetIds] = useState<string[]>([])
  const [spots, setSpots] = useState<Spot[]>([])
  const [loaded, setLoaded] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    fetchSpots()
      .then(setSpots)
      .catch((e) => setError(e.message))
      .finally(() => setLoaded(true))
  }, [])

  const visible = useMemo(() => spots.filter((s) =>
    matchesFilter(s, filter, me) && matchesSearch(s, query)), [spots, filter, me, query])
  const sheetSpots = sheetIds.map((id) => visible.find((s) => s.id === id)).filter(Boolean) as Spot[]
  const active = visible.find((s) => s.id === activeId) ?? null

  const openFromPin = (spot: Spot) => {
    setActivity(null)
    // マイページから絞り込み対象外のスポットを開くときは、カードも全件から並べる
    const matches = visible.some((s) => s.id === spot.id)
    if (!matches) { setFilter('all'); setQuery('') }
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
    setActiveId(null)
    setSpots([])
    setLoaded(false)
    try {
      const [, next] = await Promise.all([reload(), fetchSpots()])
      setSpots(next)
      setError('')
    } catch (e) {
      setError('最新の情報を読み込めませんでした。ページを再読み込みしてください。')
      throw e
    } finally {
      setLoaded(true)
    }
  }

  // 編集・削除後も開拓者や写真を再計算し、最後の投稿が消えたらシートを閉じる
  const afterPost = async (spotId: string, cleaned: boolean) => {
    try {
      const next = await fetchSpots()
      setSpots(next)
      setError(cleaned ? '' : '投稿は更新しましたが、古い写真のファイルを削除できませんでした。')
      setFilter('all')
      setQuery('')
      setList(false)
      const spot = next.find((s) => s.id === spotId)
      if (spot) {
        const others = next.filter((s) => s.id !== spot.id)
        setSheetIds([spot.id, ...sortByDistance(others, spot).map((s) => s.id)])
        setActiveId(spot.id)
      } else {
        setActiveId(null)
      }
    } catch {
      setSpots([])
      setActiveId(null)
      setError('変更は保存しました。最新の情報を表示するには再読み込みしてください。')
    } finally {
      setEditing(null)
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

  const emptyMessage = !loaded ? '読み込み中…'
    : visible.length || error ? ''
    : query.trim() ? '検索に一致するスポットがありません'
    : filter === 'wanted' ? '「行きたい！」を押したスポットがここに出ます'
    : filter !== 'all' ? '条件に合うスポットがありません'
    : '下の＋から投稿するか、マイページの「友達・設定」で友達を追加しよう'

  return (
    <main className="app">
      {tab === 'map' ? (
        <>
          <div className={list ? 'map-layer--hidden' : undefined}>
            <MapView spots={visible} activeId={activeId} onSelect={openFromPin} onBackgroundTap={() => setActiveId(null)} />
          </div>
          <SpotBrowser
            query={query}
            onSearch={(value) => { setQuery(value); setActiveId(null); if (value.trim()) setList(true) }}
            list={list}
            onList={(show) => { setList(show); setActiveId(null) }}
            filter={filter}
            onFilter={(f) => { setFilter(f); setActiveId(null) }}
            onClear={() => { setQuery(''); setFilter('all') }}
            spots={visible}
            onSelect={openFromPin}
            emptyMessage={emptyMessage}
          />
          {error && <p className="toast toast--error" role="alert">{error}</p>}
          {!list && !active && (
            <button type="button" className="feed-open" onClick={() => openActivity()} aria-haspopup="dialog">
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <rect x="3" y="4" width="18" height="16" rx="3" />
                <path d="M7 9h3v3H7zM14 9h3m-3 3h3M7 16h10" />
              </svg>
              友達の新着
            </button>
          )}
          {active && (
            <BottomSheet
              spots={sheetSpots}
              activeId={active.id}
              onActiveChange={setActiveId}
              onClose={() => setActiveId(null)}
              onToggleWant={toggleWant}
              onProfile={openActivity}
              onEdit={(spot, post) => { setEditing({ spot, post }); setTab('post') }}
              onDelete={removePost}
              deleting={deleting}
            />
          )}
        </>
      ) : tab === 'post' ? (
        <PostForm key={editing?.post.id ?? 'new'} spots={spots} editing={editing}
          onCancel={() => { setEditing(null); if (editing) openFromPin(editing.spot) }}
          onPosted={afterPost} />
      ) : (
        <MyPage spots={spots} loaded={loaded} error={error} onSelect={openFromPin} onChanged={refresh} onActivity={openActivity} />
      )}
      {activity && (
        <FriendActivity friendId={activity.friendId} spots={spots} loaded={loaded} error={error}
          onSelect={openFromPin} onRefresh={refresh} onClose={() => setActivity(null)} />
      )}
      <BottomNav tab={tab} onChange={(next) => {
        setEditing(null)
        if (next === 'map') setList(false)
        setTab(next)
      }} />
    </main>
  )
}
