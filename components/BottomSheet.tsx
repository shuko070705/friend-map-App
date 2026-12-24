'use client'
import { useEffect, useRef } from 'react'
import { useFriend, useGroup } from '@/lib/profiles'
import { GENRE_EMOJI, type Post, type Spot } from '@/lib/types'
import PostPhoto from './PostPhoto'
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

function SpotCard({ spot, active, onToggleWant, onProfile, onEdit, onDelete, deleting }: Actions & { spot: Spot; active: boolean }) {
  const friendOf = useFriend()
  const { me, friendIds } = useGroup()
  const matches = useMatches()
  const pioneer = friendOf(spot.posts[0].friendId)
  const wanted = spot.wantedBy.includes(me)
  return (
    <article className="card">
      <div className="card__place">
        <div className="card__photo">
          {active && spot.photoPath
            ? <PostPhoto key={spot.photoPath} path={spot.photoPath} alt={spot.name} />
            : <span aria-hidden>{GENRE_EMOJI[spot.genre]}</span>}
        </div>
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
