'use client'
import { useRef, useState, type ReactNode } from 'react'
import { useFriend, useGroup } from '@/lib/profiles'
import { GENRE_EMOJI, type Post, type Spot } from '@/lib/types'
import FriendsPanel from './FriendsPanel'
import { Guide } from './Onboarding'
import Avatar from './Avatar'
import { MatchNames, useMatches } from './FriendActivity'

const SECTIONS = ['履歴', '行きたい', '友達・設定'] as const
type ListProps = { spots: Spot[]; onSelect: (spot: Spot) => void }
type Props = ListProps & { loaded: boolean; error: string; onChanged: () => Promise<void>; onActivity: (id?: string) => void }

export default function MyPage({ spots, loaded, error, onSelect, onChanged, onActivity }: Props) {
  const { me, friends, profileError, reload } = useGroup()
  const profile = friends[me]
  const [section, setSection] = useState<(typeof SECTIONS)[number]>('履歴')
  const guide = useRef<HTMLDialogElement>(null)
  const [guidePage, setGuidePage] = useState(1)

  return (
    <section className="me">
      <header className="me__profile">
        <button type="button" aria-label="プロフィール写真を変更" onClick={() => setSection('友達・設定')}>
          <Avatar friend={profile} />
        </button>
        <div>
          <h1>マイページ</h1>
          {profileError ? (
            <p className="gate__error" role="alert">
              プロフィール　{profileError}
              <button className="link" type="button" onClick={reload}>再試行</button>
            </p>
          ) : <strong>{profile?.name ?? '読み込み中…'}</strong>}
        </div>
        <div className="me__actions">
          <button type="button" className="link" aria-haspopup="dialog" onClick={() => guide.current?.showModal()}>使い方</button>
          <button type="button" className="me__feed" aria-haspopup="dialog" onClick={() => onActivity()}>友達の新着</button>
        </div>
      </header>
      <dialog ref={guide} className="post composer" aria-label="使い方" onClose={() => setGuidePage(1)}>
        <div className="intro-content" aria-live="polite">
          <Guide replay page={guidePage} onPage={setGuidePage} onFinish={() => guide.current?.close()} />
        </div>
      </dialog>
      <div className="me__tabs" role="group" aria-label="マイページの表示切り替え">
        {SECTIONS.map((label) => (
          <button key={label} type="button" aria-pressed={section === label} onClick={() => setSection(label)}>
            {label}
          </button>
        ))}
      </div>
      <div className="me__body" key={section}>
        {section === '友達・設定' ? (
          <FriendsPanel onChanged={onChanged} onProfile={onActivity} />
        ) : !loaded ? (
          <p className="hint" role="status">スポットを読み込み中…</p>
        ) : error && spots.length === 0 ? (
          <p className="gate__error" role="alert">スポットを読み込めませんでした。ページを再読み込みしてください。</p>
        ) : section === '履歴' ? (
          <History spots={spots} onSelect={onSelect} />
        ) : (
          <WantList spots={spots} onSelect={onSelect} onProfile={onActivity} />
        )}
      </div>
    </section>
  )
}

type Entry = { spot: Spot; post: Post }
const newestFirst = (a: Entry, b: Entry) => b.post.postedAt.localeCompare(a.post.postedAt)
const postDate = (post: Post) => new Date(post.postedAt).toLocaleDateString('ja-JP')

function History({ spots, onSelect }: ListProps) {
  const { me } = useGroup()
  const friendOf = useFriend()
  const mine: (Entry & { count: number })[] = []
  const together: Entry[] = []

  for (const spot of spots) {
    // posts は古い順。同じ店への投稿は最新の1行にまとめ、投稿数にはすべて含める
    const posts = spot.posts.filter((p) => p.friendId === me)
    if (posts.length) mine.push({ spot, post: posts[posts.length - 1], count: posts.length })
    for (const post of spot.posts) {
      if (post.friendId !== me && post.companions?.includes(me)) together.push({ spot, post })
    }
  }
  const postCount = mine.reduce((sum, item) => sum + item.count, 0)
  const pioneerCount = mine.filter(({ spot }) => spot.posts[0].friendId === me).length

  return (
    <>
      <dl className="me__stats">
        <div><dt>投稿数</dt><dd>{postCount}<small>件</small></dd></div>
        <div><dt>開拓数</dt><dd>{pioneerCount}<small>件</small></dd></div>
      </dl>
      <SpotList title="投稿したスポット" empty="まだ投稿がありません。下の「＋」からおすすめを投稿してみよう。">
        {mine.sort(newestFirst).map(({ spot, post, count }) => (
          <SpotRow key={spot.id} spot={spot} onSelect={onSelect} pioneer={spot.posts[0].friendId === me}>
            {postDate(post)}{count > 1 && ` ・ ${count}件の投稿`}
          </SpotRow>
        ))}
      </SpotList>
      <SpotList title="一緒に行った" empty="友達の投稿で同行者に選ばれると、ここに表示されます。">
        {together.sort(newestFirst).map(({ spot, post }) => (
          <SpotRow key={post.id} spot={spot} onSelect={onSelect}>
            {postDate(post)} ・ {friendOf(post.friendId).name}の投稿
          </SpotRow>
        ))}
      </SpotList>
    </>
  )
}

function WantList({ spots, onSelect, onProfile }: ListProps & { onProfile: (id: string) => void }) {
  const { me, friendError, reload } = useGroup()
  const friendOf = useFriend()
  const matches = useMatches()
  const wanted = spots.filter((spot) => spot.wantedBy.includes(me)).map((spot) => ({ spot, ids: matches(spot) }))
  const shared = wanted.filter(({ ids }) => ids.length > 0)
  const other = wanted.filter(({ ids }) => !ids.length)
  const row = ({ spot, ids }: typeof wanted[number]) => (
    <SpotRow key={spot.id} spot={spot} onSelect={onSelect} footer={<MatchNames ids={ids} onProfile={onProfile} />}>
      予算 〜${spot.budgetMax} ・ <span aria-hidden>👑</span> {friendOf(spot.posts[0].friendId).name}が開拓
    </SpotRow>
  )
  return (
    <>
      {friendError && <p className="gate__error" role="alert">友達との一致を確認できません。
        <button className="link" type="button" onClick={reload}>再試行</button></p>}
      {shared.length > 0 && <SpotList title="友達と共通の「行きたい」">{shared.map(row)}</SpotList>}
      {(!shared.length || other.length > 0) && (
        <SpotList title={shared.length ? 'ほかの行きたいスポット' : '行きたいスポット'}
          empty="地図でスポットを開いて「行きたい！」を押すと、ここに保存されます。">
          {other.map(row)}
        </SpotList>
      )}
    </>
  )
}

function SpotList({ title, empty, children }: { title: string; empty?: string; children: ReactNode[] }) {
  return (
    <section className="me__list">
      <h2>{title}<span>{children.length}件</span></h2>
      {children.length ? <ul>{children}</ul> : <p className="hint">{empty}</p>}
    </section>
  )
}

type RowProps = { spot: Spot; onSelect: ListProps['onSelect']; pioneer?: boolean; children: ReactNode; footer?: ReactNode }

function SpotRow({ spot, onSelect, pioneer, children, footer }: RowProps) {
  return (
    <li>
      <button className="me__row" type="button" onClick={() => onSelect(spot)}>
        <span className="me__genre">{GENRE_EMOJI[spot.genre]}</span>
        <span className="me__detail">
          <strong>
            {spot.name}
            {pioneer && <span className="me__crown"><span aria-hidden>👑</span> 開拓者</span>}
          </strong>
          <small>{children}</small>
        </span>
        <span className="me__arrow" aria-hidden />
      </button>
      {footer}
    </li>
  )
}
