'use client'
import { useCallback, useEffect, useRef, useState } from 'react'
import { readPostSettings, savePost, type Audience } from '@/lib/data'
import { useAccountQuery, useGroup } from '@/lib/profiles'
import Avatar from './Avatar'
import { findSpotCandidate, type Place } from '@/lib/places'
import PostPhoto from './PostPhoto'
import { FoodChoices } from './FilterBar'
import type { FoodFilters } from '@/lib/food'
import { GENRE_EMOJI, type Genre, type Post, type Scene, type Spot } from '@/lib/types'

const TAGS = ['#神コスパ', '#リピ確定', '#2次会向き', '#デート向き', '#勉強できる', '#ボリューム満点']
const GENRES: { key: Genre; label: string }[] = [
  { key: 'ramen', label: 'ラーメン' },
  { key: 'don', label: 'ごはん' },
  { key: 'cafe', label: 'カフェ' },
  { key: 'sweets', label: 'スイーツ' },
  { key: 'izakaya', label: '飲み' },
]
const BUDGETS = [10, 20, 30, 50]

const sceneFor = (g: Genre): Scene => g === 'cafe' || g === 'sweets' ? 'cafe' : g === 'izakaya' ? 'drink' : 'lunch'

export type PostTarget = { spot: Spot; post?: Post } | { place: Place }

type Props = {
  spots: Spot[]
  target: PostTarget
  onCancel: () => void
  onPosted: (spotId: string, cleaned: boolean) => void
}

export default function PostForm({ spots, target, onCancel, onPosted }: Props) {
  const { me, friends, friendIds, friendError, profileError, reload } = useGroup()
  const dialog = useRef<HTMLDialogElement>(null)
  const post = 'spot' in target ? target.post : undefined
  const postId = post?.id
  const settings = useAccountQuery(useCallback(() => readPostSettings(postId), [postId]))
  const [selection, setSelection] = useState<Audience | null>(null)
  const audience = selection ?? settings.data?.audience
  const groups = settings.data?.groups ?? []
  const sharedGroups = groups.filter((g) => audience?.group_ids.includes(g.id))
  const destinations = [...(audience?.share_friends ? ['友達全員'] : []), ...sharedGroups.map((g) => g.name)]
  const recipients = new Set(audience?.share_friends ? friendIds : [])
  for (const group of sharedGroups) {
    for (const member of group.group_members) recipients.add(member.user_id)
  }
  recipients.delete(me)
  const mates = Object.values(friends).filter((f) => recipients.has(f.id))
  const place: Place = 'spot' in target ? target.spot : target.place
  const [choice, setChoice] = useState<'existing' | 'new' | null>(null)
  const [clearPhoto, setClearPhoto] = useState(false)
  const [file, setFile] = useState<File | null>(null)
  const [preview, setPreview] = useState('')
  const [genre, setGenre] = useState<Genre | null>(place.genre ?? null)
  const [budget, setBudget] = useState<number | null>(null)
  const [tags, setTags] = useState<string[]>(post?.tags ?? [])
  // 別の人の投稿内容を自分の共有先に自動で転記しない。
  const [food, setFood] = useState<FoodFilters>({
    cuisines: post?.cuisines ?? ('place' in target ? target.place.cuisines ?? [] : []),
    foodTags: post?.foodTags ?? [],
  })
  const [comment, setComment] = useState(post?.comment ?? '')
  const [companions, setCompanions] = useState<string[]>(post?.companions ?? [])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    const el = dialog.current
    if (!el) return
    el.showModal()
    return () => el.close()
  }, [])

  useEffect(() => {
    if (!file) { setPreview(''); return }
    const url = URL.createObjectURL(file)
    setPreview(url)
    return () => URL.revokeObjectURL(url)
  }, [file])

  const candidate = 'place' in target ? findSpotCandidate(spots, place) : undefined
  const existing = 'spot' in target ? target.spot : choice === 'existing' ? candidate : undefined
  const needsChoice = candidate && !choice
  const currentPhoto = !clearPhoto && post?.photoPath

  const toggle = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v])
  const included = companions.filter((id) => recipients.has(id))
  const configured = friends[me]?.avatar_path !== undefined
  const ready = configured && settings.data && friendIds && !profileError && !needsChoice && (!!existing || (!!genre && budget !== null))

  const submit = async () => {
    if (!ready || !audience || busy) return
    setBusy(true); setError('')
    try {
      const { spotId, cleaned } = await savePost({
        me, post, spotId: existing?.id,
        newSpot: !existing && genre && budget !== null
          ? { name: place.name, lat: place.lat, lng: place.lng, genre, scene: sceneFor(genre), budget }
          : undefined,
        comment, tags, ...food, companions: included, file, clearPhoto,
        audience: { share_friends: audience.share_friends, group_ids: sharedGroups.map((g) => g.id) },
      })
      onPosted(spotId, cleaned)
    } catch (e) {
      setError(e instanceof Error ? e.message : '投稿に失敗しました')
      setBusy(false)
    }
  }

  return (
    <dialog ref={dialog} className="post composer" aria-labelledby="post-title"
      onCancel={(event) => { event.preventDefault(); if (!busy) onCancel() }}>
      <header className="composer__bar">
        <h1 className="post__title" id="post-title"><small>{post ? '投稿を編集' : 'ここに投稿'}</small>{place.name}</h1>
        <button type="button" className="link" disabled={busy} onClick={onCancel}>キャンセル</button>
      </header>
      {place.address && <p className="hint">{place.address}</p>}

      {candidate && (
        <div className="field">
          <h2>近くに同じ名前の店があります</h2>
          <p className="hint">{GENRE_EMOJI[candidate.genre]} {candidate.name} ・ 予算 〜${candidate.budgetMax} ・ 投稿{candidate.posts.length}件</p>
          <div className="chips">
            <button className="chip" aria-pressed={choice === 'existing'} onClick={() => setChoice('existing')}>同じ店に投稿</button>
            <button className="chip" aria-pressed={choice === 'new'} onClick={() => setChoice('new')}>別の店として登録</button>
          </div>
        </div>
      )}

      {!needsChoice && (
        <>
          <div className="field audience" role="group" aria-labelledby="audience-title">
            <h2 id="audience-title">共有先（複数選択可）</h2>
            {friends[me] && !configured ? (
              <p className="gate__error" role="alert">投稿前に共有先のデータベース設定が必要です。</p>
            ) : settings.error || friendError || profileError ? (
              <p className="gate__error" role="alert">
                共有先を確認できません。{settings.error || friendError || profileError}
                <button type="button" className="link" onClick={() => { settings.reload(); reload() }}>再試行</button>
              </p>
            ) : !settings.data || !audience || !friendIds || !configured ? (
              <p className="hint" role="status">共有先を読み込み中…</p>
            ) : (
              <>
                <label>
                  <input type="checkbox" disabled={busy} checked={audience.share_friends}
                    onChange={(e) => setSelection({ ...audience, share_friends: e.target.checked })} />
                  友達全員（{friendIds.size}人）
                </label>
                {groups.map((group) => (
                  <label key={group.id}>
                    <input type="checkbox" disabled={busy} checked={audience.group_ids.includes(group.id)}
                      onChange={() => setSelection({ ...audience, group_ids: toggle(audience.group_ids, group.id) })} />
                    <span><small>グループ</small>　{group.name}</span>
                  </label>
                ))}
                <p className="hint" role="status">
                  {!destinations.length ? '自分だけが見られます。'
                    : '投稿と写真は選んだ共有先に表示されます。後から加わった人にも見えます。'}
                </p>
                {!groups.length && <p className="hint">グループは「マイページ → 友達・設定」で参加できます。</p>}
                {included.length < companions.length && <p className="hint">共有先に含まれない人は保存時に同行者から外れます。</p>}
              </>
            )}
          </div>
          <div className="field">
            <h2>写真</h2>
            <label className="photo">
              {preview ? <img src={preview} alt="選んだ写真" /> : currentPhoto ? (
                <PostPhoto key={currentPhoto} path={currentPhoto} alt="投稿した写真" />
              ) : <span>📷 写真を選ぶ（なくてもOK）</span>}
              <input className="sr-only" aria-label={preview || currentPhoto ? '写真を変更' : '写真を選ぶ'} type="file" accept="image/*" onChange={(e) => {
                const selected = e.target.files?.[0]
                if (selected) setFile(selected)
                e.target.value = ''
              }} />
            </label>
            {file ? (
              <button className="link" onClick={() => setFile(null)}>選択を取り消す</button>
            ) : post?.photoPath && (
              <button className="link" onClick={() => setClearPhoto(!clearPhoto)}>{clearPhoto ? '元の写真に戻す' : '写真を外す'}</button>
            )}
          </div>

          {!existing && (
            <div className="field">
              <h2>どんなお店？</h2>
              <div className="chips">
                {GENRES.map((g) => (
                  <button key={g.key} className="chip" aria-pressed={genre === g.key} onClick={() => setGenre(g.key)}>
                    {GENRE_EMOJI[g.key]} {g.label}
                  </button>
                ))}
              </div>
              <h2>1人あたりの予算</h2>
              <div className="chips">
                {BUDGETS.map((b) => (
                  <button key={b} className="chip" aria-pressed={budget === b} onClick={() => setBudget(b)}>
                    〜${b}
                  </button>
                ))}
              </div>
            </div>
          )}

          <details className="field food-post">
            <summary>料理ジャンル・食事の特徴（任意）
              <small>{[...food.cuisines, ...food.foodTags].join('・')}</small>
            </summary>
            <FoodChoices value={food} onChange={setFood} />
          </details>

          <div className="field">
            <h2>ひとこと</h2>
            <div className="chips">
              {Array.from(new Set([...TAGS, ...(post?.tags ?? [])])).map((t) => (
                <button key={t} className="chip" aria-pressed={tags.includes(t)} onClick={() => setTags(toggle(tags, t))}>{t}</button>
              ))}
            </div>
            <label htmlFor="post-comment" className="sr-only">ひとこと</label>
            <input id="post-comment" className="memo" value={comment} onChange={(e) => setComment(e.target.value)} maxLength={80} placeholder="おすすめポイントを一言（任意）" />
          </div>

          {mates.length > 0 && (
            <div className="field">
              <h2>一緒に行った人</h2>
              <div className="chips">
                {mates.map((f) => (
                  <button key={f.id} className="chip" aria-pressed={companions.includes(f.id)} onClick={() => setCompanions(toggle(companions, f.id))}>
                    <Avatar friend={f} /> {f.name}
                  </button>
                ))}
              </div>
            </div>
          )}
        </>
      )}

      {error && <p className="gate__error" role="alert">{error}</p>}
      <div className="post__submit">
        {audience && !needsChoice && configured && (
          <small>共有先　{destinations.join('・') || '自分のみ'}</small>
        )}
        <button className="gate__btn" disabled={!ready || busy} onClick={submit}>{busy ? '保存中…' : post ? '変更を保存' : '投稿する'}</button>
      </div>
    </dialog>
  )
}
