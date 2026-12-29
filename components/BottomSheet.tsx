'use client'
import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { useFriend, useGroup } from '@/lib/profiles'
import { GENRE_EMOJI, type Post, type Spot } from '@/lib/types'
import { usePostPhoto } from './PostPhoto'
import Avatar from './Avatar'
import { MatchNames, useMatches } from './FriendActivity'

type Actions = {
  onProfile: (id: string) => void
  onToggleWant: (id: string) => void
  onEdit: (spot: Spot, post: Post) => void
  onDelete: (spot: Spot, post: Post) => void
  deleting: boolean
}

type Props = Actions & {
  spots: Spot[] // 近い順に並んだカード
  activeId: string
  onPost: () => void
  onActiveChange: (id: string) => void
  onClose: () => void
}

export default function BottomSheet({ spots, activeId, onPost, onActiveChange, onClose, ...actions }: Props) {
  const rail = useRef<HTMLDivElement>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const firstId = spots[0]?.id

  // ピンをタップして開き直したら先頭カードへ戻す
  useEffect(() => {
    rail.current?.scrollTo({ left: 0, behavior: 'auto' })
    return () => clearTimeout(timer.current)
  }, [firstId])

  // スワイプが止まったら、中央にあるカードをアクティブにする（地図もそこへ移動）
  const onScroll = () => {
    clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      const el = rail.current
      if (!el) return
      const center = el.scrollLeft + el.clientWidth / 2
      let best = 0, bestDist = Infinity
      Array.from(el.children).forEach((c, i) => {
        const child = c as HTMLElement
        const d = Math.abs(child.offsetLeft + child.offsetWidth / 2 - center)
        if (d < bestDist) { best = i; bestDist = d }
      })
      const id = spots[best]?.id
      if (id && id !== activeId) onActiveChange(id)
    }, 120)
  }

  return (
    <section className="sheet" aria-label="スポットの詳細">
      <div className="sheet__bar">
        <button className="sheet__post" type="button" disabled={actions.deleting} aria-haspopup="dialog" onClick={onPost}>＋ ここに投稿</button>
        <button className="sheet__close" onClick={onClose} aria-label="閉じる">✕</button>
      </div>
      <div className="rail" ref={rail} onScroll={onScroll}>
        {spots.map((spot) => (
          <SpotCard key={spot.id} spot={spot} active={spot.id === activeId} {...actions} />
        ))}
      </div>
    </section>
  )
}

type PhotoPost = Post & { photoPath: string }

function CardPhotos({ photos, name }: { photos: PhotoPost[]; name: string }) {
  const friendOf = useFriend()
  const dialog = useRef<HTMLDialogElement>(null)
  const start = useRef<{ x: number; y: number } | null>(null)
  const swiped = useRef(false)
  const [index, setIndex] = useState(0)
  const [zoomed, setZoomed] = useState(false)
  const current = Math.min(index, photos.length - 1)
  const multiple = photos.length > 1
  const post = photos[current]
  const author = friendOf(post.friendId).name
  const { image, ready } = usePostPhoto(post.photoPath, name + 'の写真（' + author + '）')
  const move = (step: number) => setIndex((current + step + photos.length) % photos.length)
  const gesture = {
    onPointerDown(e: PointerEvent) {
      swiped.current = false
      if (!multiple || !e.isPrimary) return
      start.current = { x: e.clientX, y: e.clientY }
      e.currentTarget.setPointerCapture(e.pointerId)
    },
    onPointerCancel() { start.current = null },
    onPointerUp(e: PointerEvent) {
      if (!start.current || !e.isPrimary) return
      const dx = e.clientX - start.current.x
      const dy = e.clientY - start.current.y
      start.current = null
      if (Math.abs(dx) < 22 || Math.abs(dx) <= Math.abs(dy)) return
      swiped.current = true
      move(dx < 0 ? 1 : -1)
    },
  }
  const caption = (
    <div className="photo-caption" aria-live="polite">
      {multiple && <div className="photo-step">
        <button type="button" aria-label="前の写真" onClick={() => move(-1)}>‹</button>
        <span>{current + 1}/{photos.length}</span>
        <button type="button" aria-label="次の写真" onClick={() => move(1)}>›</button>
      </div>}
      <span>{author}</span>
    </div>
  )
  return (
    <>
      <button type="button" className="card__photo" aria-label={author + 'の写真を拡大'} aria-haspopup="dialog"
        aria-disabled={!ready} data-swipe={multiple} {...gesture}
        onClick={e => {
          if (!ready || (swiped.current && e.detail)) return
          setZoomed(true)
          dialog.current?.showModal()
        }}>
        {image}
      </button>
      {caption}
      <dialog ref={dialog} className="photo-zoom" aria-label={name + 'の写真'} onClose={() => setZoomed(false)}
        onKeyDown={e => {
          if (e.key === 'ArrowLeft') move(-1)
          if (e.key === 'ArrowRight') move(1)
        }}>
        <button type="button" className="sheet__close" aria-label="拡大表示を閉じる" onClick={() => dialog.current?.close()}>✕</button>
        {zoomed && <>
          <div className="photo-large" data-swipe={multiple} {...gesture}>{image}</div>
          {caption}
        </>}
      </dialog>
    </>
  )
}

function SpotCard({ spot, active, onToggleWant, onProfile, onEdit, onDelete, deleting }: Actions & { spot: Spot; active: boolean }) {
  const friendOf = useFriend()
  const { me, friendIds } = useGroup()
  const matches = useMatches()
  const pioneer = friendOf(spot.posts[0].friendId)
  const wanted = spot.wantedBy.includes(me)
  const photos = active ? spot.posts.filter((p): p is PhotoPost => !!p.photoPath).reverse() : []
  return (
    <article className="card">
      <div className="card__place">
        {photos.length
          ? <CardPhotos key={photos[0].id} photos={photos} name={spot.name} />
          : <div className="card__photo" aria-hidden>{GENRE_EMOJI[spot.genre]}</div>}
        <a className="card__maps" target="_blank" rel="noopener noreferrer"
          href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${spot.lat},${spot.lng}`)}`}
          aria-label={`${spot.name}をGoogle マップで開く（新しいタブ）`}>
          Google マップ<br />で開く <span aria-hidden>↗</span>
        </a>
      </div>
      <div className="card__body">
        <h2 className="card__name">{spot.name}</h2>
        <p className="card__meta">
          予算 〜${spot.budgetMax}　👑 {pioneer.name}が開拓
        </p>
        <ul className="tags">
          {spot.cuisines?.map(c => <li key={c}>{c}</li>)}
          {spot.tags.map((t) => <li key={t}>{t}</li>)}
        </ul>
        <ul className="posts">
          {spot.posts.map((p) => {
            const f = friendOf(p.friendId)
            return (
              <li key={p.id}>
                <Avatar friend={f} />
                <span className="post-entry">
                  <small>
                    {friendIds?.has(p.friendId)
                      ? <button type="button" className="link post-author" aria-haspopup="dialog" onClick={() => onProfile(p.friendId)}>{f.name}</button>
                      : p.friendId === me ? '自分' : f.name}
                    {' ・ '}{new Date(p.postedAt).toLocaleDateString('ja-JP')}
                  </small>
                  {p.comment}
                  {!!p.foodTags?.length && <small className="food-note">感想　{p.foodTags.join('・')}</small>}
                  {p.companions && p.companions.length > 0 && (
                    <small className="with"> 👥 {p.companions.map((id) => (
                      <Avatar key={id} friend={friendOf(id)} label={friendOf(id).name} />
                    ))}</small>
                  )}
                  {p.friendId === me && (
                    <span className="post-actions">
                      <button className="link" type="button" disabled={deleting} onClick={() => onEdit(spot, p)}>編集</button>
                      <button className="link" type="button" disabled={deleting} onClick={() => onDelete(spot, p)}>削除</button>
                    </span>
                  )}
                </span>
              </li>
            )
          })}
        </ul>
        <button className="want" aria-pressed={wanted} onClick={() => onToggleWant(spot.id)}>
          {wanted ? '✓ 行きたい！に入れた' : '行きたい！'}
          {spot.wantedBy.length > 0 && <small>{spot.wantedBy.length}人</small>}
        </button>
        <MatchNames ids={matches(spot)} onProfile={onProfile} />
      </div>
    </article>
  )
}
