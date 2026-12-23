'use client'
import { useEffect, useState } from 'react'
import { savePost } from '@/lib/data'
import { useGroup } from '@/lib/profiles'
import { CAMPUS_CENTER } from '@/lib/dummyData'
import { findSpotCandidate, nearbyPlaces, searchPlaces, type Place } from '@/lib/places'
import PostPhoto from './PostPhoto'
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
const campus = { lat: CAMPUS_CENTER[0], lng: CAMPUS_CENTER[1] }

const sceneFor = (g: Genre): Scene => g === 'cafe' || g === 'sweets' ? 'cafe' : g === 'izakaya' ? 'drink' : 'lunch'

type Props = {
  spots: Spot[]
  editing: { spot: Spot; post: Post } | null
  onCancel: () => void
  onPosted: (spotId: string, cleaned: boolean) => void
}

export default function PostForm({ spots, editing, onCancel, onPosted }: Props) {
  const { me, friends } = useGroup()
  const post = editing?.post
  const [place, setPlace] = useState<Place | null>(editing?.spot ?? null)
  const [choice, setChoice] = useState<'existing' | 'new' | null>(null)
  const [clearPhoto, setClearPhoto] = useState(false)
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<Place[] | null>(null)
  const [searching, setSearching] = useState(false)
  const [file, setFile] = useState<File | null>(null)
  const [preview, setPreview] = useState('')
  const [genre, setGenre] = useState<Genre | null>(null)
  const [budget, setBudget] = useState<number | null>(null)
  const [tags, setTags] = useState<string[]>(post?.tags ?? [])
  const [comment, setComment] = useState(post?.comment ?? '')
  const [companions, setCompanions] = useState<string[]>(post?.companions ?? [])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!file) { setPreview(''); return }
    const url = URL.createObjectURL(file)
    setPreview(url)
    return () => URL.revokeObjectURL(url)
  }, [file])

  const candidate = place && !editing ? findSpotCandidate(spots, place) : undefined
  const existing = editing?.spot ?? (choice === 'existing' ? candidate : undefined)
  const needsChoice = candidate && !choice
  const currentPhoto = !clearPhoto && post?.photoPath

  const choose = (p: Place) => {
    setChoice(null); setPlace(p); setResults(null); setGenre(p.genre ?? null); setBudget(null)
  }

  const run = async (fn: () => Promise<Place[]>) => {
    setSearching(true); setError('')
    try { setResults(await fn()) } catch (e) { setError((e as Error).message) } finally { setSearching(false) }
  }
  const search = () => query.trim() && run(() => searchPlaces(query.trim(), campus))
  const nearby = () =>
    run(
      () =>
        new Promise<Place[]>((resolve, reject) => {
          const go = (c: { lat: number; lng: number }) => nearbyPlaces(c).then(resolve, reject)
          // 現在地が取れなければキャンパス周辺を探す
          navigator.geolocation
            ? navigator.geolocation.getCurrentPosition((p) => go({ lat: p.coords.latitude, lng: p.coords.longitude }), () => go(campus), { timeout: 6000 })
            : go(campus)
        }),
    )

  const toggle = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v])
  const ready = !!place && !needsChoice && (!!existing || (!!genre && budget !== null))

  const submit = async () => {
    if (!place || !ready || busy) return
    setBusy(true); setError('')
    try {
      const { spotId, cleaned } = await savePost({
        me, post, spotId: existing?.id,
        newSpot: !existing && genre && budget !== null
          ? { name: place.name, lat: place.lat, lng: place.lng, genre, scene: sceneFor(genre), budget }
          : undefined,
        comment, tags, companions, file, clearPhoto,
      })
      onPosted(spotId, cleaned)
    } catch (e) {
      setError(e instanceof Error ? e.message : '投稿に失敗しました')
      setBusy(false)
    }
  }

  const mates = Object.values(friends).filter((f) => f.id !== me)

  return (
    <section className="post">
      <h1 className="post__title">{editing ? '投稿を編集' : 'おすすめを投稿'}</h1>
      <p className="hint">投稿と写真は、あなたの友達全員と、参加中の各グループのメンバーに共有されます。</p>

      <div className="field">
        <h2>場所</h2>
        {place ? (
          <div className="picked">
            <div>
              <b>{place.name}</b>
              {place.address && <p className="hint">{place.address}</p>}
            </div>
            {!editing && <button className="link" onClick={() => setPlace(null)}>変更</button>}
          </div>
        ) : (
          <>
            <form className="search" onSubmit={(e) => { e.preventDefault(); search() }}>
              <label htmlFor="place-query" className="sr-only">店名で探す</label>
              <input id="place-query" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="店名で探す（例: Starbucks Dinkytown）" />
              <button disabled={searching}>探す</button>
            </form>
            <button className="nearby" onClick={nearby} disabled={searching}>📍 現在地の周辺から選ぶ</button>
            {searching && <p className="hint">探しています…</p>}
            {results && results.length === 0 && <p className="hint">見つかりませんでした。別の言葉で試してください。</p>}
            {results && results.length > 0 && (
              <ul className="results">
                {results.map((r, i) => (
                  <li key={i}>
                    <button onClick={() => choose(r)}>
                      <b>{r.genre ? GENRE_EMOJI[r.genre] : '📍'} {r.name}</b>
                      {r.address && <small>{r.address}</small>}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </div>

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

      {place && !needsChoice && (
        <>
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
                    {f.face} {f.name}
                  </button>
                ))}
              </div>
            </div>
          )}
        </>
      )}

      {error && <p className="gate__error" role="alert">{error}</p>}
      <div className="post__submit">
        {editing && <button className="gate__btn gate__btn--sub" disabled={busy} onClick={onCancel}>キャンセル</button>}
        <button className="gate__btn" disabled={!ready || busy} onClick={submit}>{busy ? '保存中…' : editing ? '変更を保存' : '投稿する'}</button>
      </div>
    </section>
  )
}
