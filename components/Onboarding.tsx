'use client'
import { useRef, useState, type FormEvent } from 'react'
import { useGroup } from '@/lib/profiles'
import { supabase } from '@/lib/supabase'
import type { Step } from '@/lib/onboarding'
import FriendsPanel from './FriendsPanel'
import ProfilePhotoSettings from './ProfilePhotoSettings'

const pages = [
  ['🍜', '友達のおすすめを地図で発見', 'マイページの「友達・設定」で友達コードを交換。相手のコードを入力して「友達申請を送る」を押し、相手が承認すると友達になります。'],
  ['🔎', '今日の気分でお店探し', '店名で検索したり、料理や予算で絞り込んだりできます。ピンをタップして感想をチェック。写真は左右にスワイプで切り替え、タップで拡大できます。'],
  ['☕', '気になるお店は「行きたい」に', 'お店のカードでハートを押すと、マイページからいつでも見返せます。'],
  ['📍', 'お気に入りを地図に追加', '店名で検索して「ここに投稿」を選びます。見つからないときは地図を長押し（PCは右クリック）。お店のカードで自分の投稿を「編集」「削除」できます。'],
  ['🤝', '共有する相手は自分で選べます', '初期設定は「友達全体」で、後から追加した友達にも共有されます。「自分のみ」や「グループ限定」にも変更できます。グループは「友達・設定」で作成するか、招待コードで参加申請し、管理者の承認を待ちます。'],
]

type Props = {
  step: Exclude<Step, 'done'>
  onStep: (step: Step) => void
  loaded: boolean
  count: number | null
  error: string
  retry: () => Promise<void>
  onAdd: () => void
}

function Profile({ next }: { next: () => void }) {
  const { me, friends, reload } = useGroup()
  const [name, setName] = useState(friends[me].name)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  async function save(e: FormEvent) {
    e.preventDefault()
    if (busy || !name.trim()) return
    if (name.trim() === friends[me].name) return next()
    setBusy(true)
    setFailed(false)
    try {
      const { error } = await supabase.from('profiles').update({ name: name.trim() }).eq('id', me).select('id').single()
      if (error) throw error
      await reload()
      next()
    } catch {
      setFailed(true)
      setBusy(false)
    }
  }
  return (
    <>
      <h1>プロフィールを設定</h1>
      <p>友達にわかる名前にしましょう。写真はあとからでも追加できます。</p>
      <ProfilePhotoSettings />
      <form className="gate__form" onSubmit={save}>
        <label>表示名<input value={name} maxLength={20} required disabled={busy}
          onChange={e => setName(e.target.value)} autoComplete="nickname" /></label>
        {failed && <span className="gate__error" role="alert">表示名を保存できませんでした。もう一度お試しください。</span>}
        <button className="gate__btn" disabled={busy || !name.trim()}>{busy ? '保存中…' : '次へ'}</button>
      </form>
    </>
  )
}

export function Guide({ page, onPage, onFinish, replay = false }: {
  page: number; onPage: (page: number) => void; onFinish: () => void; replay?: boolean
}) {
  const [icon, title, detail] = pages[page - 1]
  const last = page === pages.length
  const start = useRef<{ x: number; y: number } | null>(null)
  return (
    <>
      <div className="intro-guide" data-swipe="true"
        onPointerDown={e => {
          start.current = e.isPrimary && e.button === 0 ? { x: e.clientX, y: e.clientY } : null
          if (start.current) e.currentTarget.setPointerCapture(e.pointerId)
        }}
        onPointerCancel={() => { start.current = null }}
        onPointerUp={e => {
          if (!start.current || !e.isPrimary) return
          const dx = e.clientX - start.current.x
          const dy = e.clientY - start.current.y
          start.current = null
          if (Math.abs(dx) < 40 || Math.abs(dx) <= Math.abs(dy) * 1.5) return
          if (dx < 0 && !last) onPage(page + 1)
          if (dx > 0 && page > 1) onPage(page - 1)
        }}
      >
        <div className="intro-map" aria-hidden="true"><span>{icon}</span></div>
        <div className="intro-pages" aria-label={`使い方 ${page} / ${pages.length}`}>
          {pages.map(([, label], i) => <i key={label} aria-current={page === i + 1 ? 'step' : undefined} />)}
          {page} / {pages.length}
        </div>
        <h1>{title}</h1>
        <p>{detail}</p>
      </div>
      <button className="gate__btn" type="button" onClick={() => last ? onFinish() : onPage(page + 1)}>
        {last ? (replay ? 'マイページに戻る' : 'お気に入りを紹介する') : '次へ'}
      </button>
      <div className="intro-row">
        {(!replay || page > 1) && <button type="button" className="link" onClick={() => onPage(page - 1)}>戻る</button>}
        <button type="button" className="link" onClick={onFinish}>{replay ? '閉じる' : 'チュートリアルをスキップ'}</button>
      </div>
    </>
  )
}

function Favorites({ count, onAdd, start }: { count: number; onAdd: () => void; start: () => void }) {
  const goal = count >= 3
  const message = count === 0 ? <>まずは1店舗の投稿が必要です。<br />2店舗目からは任意です。</>
    : count === 1 ? <>最初の投稿完了！<br />もう少しおすすめを共有してみよう！</>
    : count === 2 ? 'あと1店舗でおすすめ目標達成！'
    : '3店舗達成！友達とグルメマップを楽しもう！'
  const add = <button type="button" className={goal ? 'gate__btn gate__btn--sub' : 'gate__btn'} onClick={onAdd}>
    {count ? 'もう1店舗追加する' : 'お店を追加する'}
  </button>
  return (
    <>
      <h1>お気に入りのお店を教えて！</h1>
      <p>あなたのおすすめが、<br />友達の次のお気に入りになるかも。</p>
      <div className="intro-goal">
        <div className="intro-row"><strong>お気に入りの記録</strong><b>{count}店舗</b></div>
        <progress value={Math.min(count, 3)} max={3} aria-label="おすすめ目標までの進み具合" />
        <ol>
          {['🍜', '☕', '🍰'].map((icon, i) => (
            <li key={icon} className={count > i ? 'posted' : ''}>
              <span aria-hidden="true">{count > i ? '✓' : icon}</span>
              <strong>{i + 1}店舗目</strong>
              <small>{count > i ? '投稿済み' : i === 0 ? '必須' : 'おすすめ'}</small>
            </li>
          ))}
        </ol>
      </div>
      <strong role="status">{message}</strong>
      <p>よく行くお店や、<br />お気に入りのカフェを追加してみよう！</p>
      <small>同じお店は1店舗として数えます。<br />自分のみの投稿でもOKです。</small>
      {!goal && add}
      <button type="button" className={goal ? 'gate__btn' : 'gate__btn gate__btn--sub'} disabled={!count} onClick={start}>
        ともマップを始める
      </button>
      {goal && add}
    </>
  )
}

export default function Onboarding({ step, onStep, count, loaded, error, retry, onAdd }: Props) {
  const [settings, setSettings] = useState(false)
  const { me, friends, profileError, friendError } = useGroup()
  // 投稿の確認後は、プロフィールや友達の取得に失敗しても開始できる。
  const canStart = step === 'post' && count !== null && count > 0
  const problem = (loaded && count === null && error) || (!canStart && (profileError || friendError))
  if (settings) return (
    <main className="me intro-settings">
      <header className="intro-row">
        <h1>アカウント設定</h1>
        <button type="button" className="link" onClick={() => setSettings(false)}>閉じる</button>
      </header>
      <div className="me__body"><FriendsPanel onChanged={retry} /></div>
    </main>
  )
  return (
    <main className="intro">
      <header className="intro-row">
        <strong><span aria-hidden="true">📍</span>ともマップ</strong>
        <button type="button" className="link" onClick={() => setSettings(true)}>設定・ログアウト</button>
      </header>
      <section key={step} className="intro-content">
        {problem ? (
          <>
            <h1>情報を確認できませんでした</h1>
            <p role="alert">{problem}</p>
            <button className="gate__btn" type="button" onClick={() => void retry().catch(() => {})}>再試行</button>
          </>
        ) : !loaded || count === null || (!canStart && !friends[me]) ? (
          <p role="status">プロフィールと投稿を確認中…</p>
        ) : step === 'profile' ? <Profile next={() => onStep(1)} />
          : step === 'post' ? <Favorites count={count} onAdd={onAdd} start={() => { if (count > 0) onStep('done') }} />
          : <Guide page={step} onPage={page => onStep(page === 0 ? 'profile' : page)} onFinish={() => onStep('post')} />}
      </section>
    </main>
  )
}
