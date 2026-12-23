'use client'
import { useEffect, useRef, useState } from 'react'
import { useFriend, useGroup } from '@/lib/profiles'
import { GENRE_EMOJI, type Post, type Spot } from '@/lib/types'
import PostPhoto from './PostPhoto'

// wantedBy には同じグループの人も含まれる。自分と直接の友達がともに保存した店だけを扱う。
export function useMatches() {
  const { me, friendIds } = useGroup()
  return (spot: Spot) => spot.wantedBy.includes(me)
    ? spot.wantedBy.filter((id) => friendIds?.has(id))
    : []
}

type OpenProfile = (id: string) => void
type SelectSpot = (spot: Spot) => void

export function MatchNames({ ids, onProfile }: { ids: string[]; onProfile: OpenProfile }) {
  const friendOf = useFriend()
  if (!ids.length) return null
  return (
    <div className="matches">
      <span>♥ 「行きたい」が一致</span>
      {ids.map((id) => (
        <button key={id} type="button" aria-haspopup="dialog" onClick={() => onProfile(id)}>
          <span aria-hidden>{friendOf(id).face}</span> {friendOf(id).name}
        </button>
      ))}
    </div>
  )
}

type Props = {
  friendId?: string
  spots: Spot[]
  loaded: boolean
  error: string
  onRefresh: () => Promise<void>
  onSelect: SelectSpot
  onClose: () => void
}

export default function FriendActivity({ friendId, spots, loaded, error, onRefresh, onSelect, onClose }: Props) {
  const { me, friends, friendIds, profileError, friendError } = useGroup()
  const matches = useMatches()
  const dialog = useRef<HTMLDialogElement>(null)
  const title = useRef<HTMLHeadingElement>(null)
  const [id, setId] = useState(friendId)
  const profile = id && friendIds?.has(id) ? friends[id] : undefined
  const fromFeed = !!id && !friendId

  useEffect(() => {
    const el = dialog.current
    if (!el) return
    el.showModal()
    return () => el.close()
  }, [])

  useEffect(() => {
    title.current?.focus()
  }, [id])

  const entries = spots.flatMap((spot) => spot.posts
    .filter((post) => friendIds?.has(post.friendId))
    .map((post) => ({ spot, post })))
    .sort((a, b) => Date.parse(b.post.postedAt) - Date.parse(a.post.postedAt))
  const history = profile ? entries.filter(({ post }) => post.friendId === profile.id) : []
  const shared = profile ? spots.filter((spot) => matches(spot).includes(profile.id)) : []
  const problem = friendError || profileError || (error && !spots.length && 'スポットを読み込めませんでした。')
  const refresh = () => {
    // 更新の失敗は親から渡されたエラーをこの画面内に表示する。
    onRefresh().catch(() => {})
  }

  return (
    <dialog ref={dialog} className="activity" aria-labelledby="activity-title" onCancel={onClose}>
      <header className="activity__bar">
        {fromFeed && <button type="button" className="link" onClick={() => setId(undefined)}>‹ 戻る</button>}
        <h2 id="activity-title" ref={title} tabIndex={-1}>{id ? '友達のプロフィール' : '友達の新着投稿'}</h2>
        {!id && !problem && <button type="button" className="link" disabled={!loaded} onClick={refresh}>更新</button>}
        <button type="button" className="activity__close" aria-label="閉じる" onClick={onClose}>✕</button>
      </header>
      {problem ? (
        <p className="gate__error" role="alert">{problem}
          <button type="button" className="link" onClick={refresh} disabled={!loaded}>再試行</button>
        </p>
      ) : !loaded || !friendIds || !friends[me] ? (
        <p className="hint" role="status">読み込み中…</p>
      ) : (
        <>
          {!friendId && (
            <section className="activity__body" hidden={!!id}>
              {!friendIds.size ? <p className="hint">マイページの「友達・設定」で友達を追加すると、ここに投稿が届きます。</p>
                : <PostList entries={entries} onSelect={onSelect} onProfile={setId} />}
            </section>
          )}
          {id && (profile ? (
            <section className="activity__body">
              <div className="me__profile">
                <span className="avatar" style={{ background: profile.color }} aria-hidden>{profile.face}</span>
                <strong>{profile.name}</strong>
              </div>
              <dl className="me__stats">
                <div><dt>投稿数</dt><dd>{history.length}<small>件</small></dd></div>
                <div><dt>開拓数</dt><dd>{history.filter(({ spot, post }) => spot.posts[0].id === post.id).length}<small>件</small></dd></div>
              </dl>
              <div className="me__list">
                <h2>共通の「行きたい」<span>{shared.length}件</span></h2>
                {shared.length === 0 ? <p className="hint">2人が「行きたい！」を押したお店がここに並びます。</p> : (
                  <ul>
                    {shared.map((spot) => (
                      <li key={spot.id}>
                        <button type="button" className="me__row" onClick={() => onSelect(spot)}>
                          <span className="me__genre">{GENRE_EMOJI[spot.genre]}</span>
                          <span className="me__detail"><strong>{spot.name}</strong><small>予算 〜${spot.budgetMax}</small></span>
                          <span className="me__arrow" aria-hidden />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <h3>投稿履歴</h3>
              <PostList entries={history} onSelect={onSelect} />
            </section>
          ) : <p className="hint" role="status">この友達のプロフィールは表示できません。</p>)}
        </>
      )}
    </dialog>
  )
}

type PostListProps = {
  entries: { spot: Spot; post: Post }[]
  onSelect: SelectSpot
  onProfile?: OpenProfile
}

function PostList({ entries, onSelect, onProfile }: PostListProps) {
  const friendOf = useFriend()
  const [limit, setLimit] = useState(10)
  if (!entries.length) return <p className="hint">{onProfile ? '友達の投稿はまだありません。' : 'まだ投稿がありません。'}</p>
  return (
    <>
      <ol className="feed">
        {entries.slice(0, limit).map(({ spot, post }) => {
          const author = friendOf(post.friendId)
          return (
            <li key={post.id}>
              <div className="feed__byline">
                {onProfile && (
                  <button type="button" className="friend-link" onClick={() => onProfile(post.friendId)}>
                    <span className="avatar" style={{ background: author.color }} aria-hidden>{author.face}</span>
                    {author.name}<span className="me__arrow" aria-hidden />
                  </button>
                )}
                <time dateTime={post.postedAt}>{new Date(post.postedAt).toLocaleString('ja-JP', {
                  year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit',
                })}</time>
              </div>
              <button type="button" className="me__row" onClick={() => onSelect(spot)}>
                {post.photoPath ? <span className="card__photo"><PostPhoto key={post.photoPath} path={post.photoPath} alt={spot.name} /></span>
                  : <span className="me__genre">{GENRE_EMOJI[spot.genre]}</span>}
                <span className="me__detail">
                  <strong>{spot.name}{spot.posts[0].id === post.id && <span className="me__crown">👑 開拓者</span>}</strong>
                  {post.comment && <span className="feed__comment">{post.comment}</span>}
                  <small>予算 〜${spot.budgetMax}　{post.tags?.join('　')}</small>
                </span>
                <span className="me__arrow" aria-hidden />
              </button>
            </li>
          )
        })}
      </ol>
      {entries.length > limit && (
        <button type="button" className="gate__btn gate__btn--sub" onClick={() => setLimit(limit + 10)}>もっと見る</button>
      )}
    </>
  )
}
