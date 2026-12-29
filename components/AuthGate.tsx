'use client'
import { useEffect, useMemo, useState, type FormEvent } from 'react'
import type { Session } from '@supabase/supabase-js'
import { supabase } from '@/lib/supabase'
import { downloadPhoto } from '@/lib/image'
import { GroupProvider, useAccountQuery } from '@/lib/profiles'
import type { Friend } from '@/lib/types'
import PasswordForm, { NewPasswordFields, passwordError } from './PasswordForm'

// SDK が初期化中にリカバリー通知を送った場合にも、リンクの種類を覚えておく。
const recoveryLink = typeof window !== 'undefined' && /(?:^#|&)type=recovery(?:&|$)/.test(window.location.hash)

export default function AuthGate({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<Session | null | undefined>(undefined)
  const [recovering, setRecovering] = useState(recoveryLink)
  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session))
    const { data } = supabase.auth.onAuthStateChange((event, next) => {
      if (event === 'PASSWORD_RECOVERY') setRecovering(true)
      if (!next) setRecovering(false)
      setSession(next)
    })
    return () => data.subscription.unsubscribe()
  }, [])

  if (session === undefined) return <div className="gate"><p>読み込み中…</p></div>
  if (!session) return <Login />
  if (recovering) return (
    <main className="gate">
      <h1 className="gate__title">パスワードの設定</h1>
      <p className="gate__lead">{session.user.email}</p>
      <PasswordForm recovery />
      <button type="button" className="link" onClick={() => setRecovering(false)}>地図へ</button>
    </main>
  )
  return <Account key={session.user.id} me={session.user.id}>{children}</Account>
}

// 地図に必要な公開範囲内の表示名とアイコンだけを取得する。
const readProfiles = async () => {
  const result = await supabase.from('profiles').select('id,name,face,color,avatar_path').returns<Friend[]>()
  // SQL 実行前も地図や表示名は使えるようにする。
  if (result.error?.code === '42703') return supabase.from('profiles').select('id,name,face,color').returns<Friend[]>()
  return result
}
const readFriends = () => supabase.from('friendships').select('friend_id').returns<{ friend_id: string }[]>()

// 表示された人だけ取得し、同じ人のピン・コメント・ナビで1つのURLを共有する。
function withAvatar(profile: Friend) {
  const path = profile.avatar_path
  let controller: AbortController | undefined
  let request: Promise<string | undefined> | undefined
  let url: string | undefined
  const loadAvatar = path ? () => {
    if (request) return request
    controller = new AbortController()
    const { signal } = controller
    request = downloadPhoto(supabase, 'profile-photos', path, signal, 'thumb').then(({ data }) => {
      if (signal.aborted || !data) return
      url = URL.createObjectURL(data)
      return url
    }).catch(() => undefined)
    return request
  } : undefined
  const release = () => {
    controller?.abort()
    if (url) URL.revokeObjectURL(url)
    request = undefined
    url = undefined
  }
  return { ...profile, loadAvatar, release }
}

function Account({ me, children }: { me: string; children: React.ReactNode }) {
  const { data, error, reload: reloadProfiles } = useAccountQuery(readProfiles)
  const friendships = useAccountQuery(readFriends)
  const friendIds = useMemo(() => friendships.data
    ? new Set(friendships.data.map((row) => row.friend_id).filter((id) => id !== me))
    : null, [friendships.data, me])
  const friends = useMemo(() => Object.fromEntries((data ?? []).map(p => [p.id, withAvatar(p)])), [data])
  useEffect(() => () => {
    for (const friend of Object.values(friends)) friend.release()
  }, [friends])
  const profileError = error || (data && !friends[me] ? '自分のプロフィールが見つかりません。' : '')
  const reload = async () => { await Promise.all([reloadProfiles(), friendships.reload()]) }

  return (
    <GroupProvider value={{ me, friends, friendIds, profileError, friendError: friendships.error, reload }}>
      {children}
    </GroupProvider>
  )
}

const actions = {
  login: 'ログイン',
  signup: '新規登録',
  reset: 'パスワード設定メールを送る',
  link: 'ログインリンクを送る',
}
const connectionError = '通信できませんでした。接続を確認してください。'
type Mode = keyof typeof actions

function Login() {
  const [mode, setMode] = useState<Mode>('login')
  const [email, setEmail] = useState('')
  const [sent, setSent] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const regular = mode === 'login' || mode === 'signup'

  const changeMode = (next: Mode) => {
    setMode(next)
    setError('')
    setSent(false)
  }

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (busy) return
    const fields = new FormData(e.currentTarget)
    const password = String(fields.get('password') ?? '')
    const address = String(fields.get('email') ?? '').trim()
    setEmail(address)
    const origin = window.location.origin
    if (mode === 'signup' && password !== fields.get('confirmation')) {
      setError('パスワードが一致しません。')
      return
    }
    setBusy(true)
    setError('')
    try {
      if (mode === 'login') {
        const result = await supabase.auth.signInWithPassword({ email: address, password })
        if (result.error) {
          if (result.error.status === 0) setError(connectionError)
          else if (result.error.code === 'email_not_confirmed') setError('登録時の確認メールを開いてください。')
          else setError('ログインできませんでした。メールアドレスとパスワードを確認してください。')
        }
      } else if (mode === 'signup') {
        const result = await supabase.auth.signUp({ email: address, password, options: { emailRedirectTo: origin } })
        if (result.error) {
          if (result.error.status === 0) setError(connectionError)
          else if (result.error.code === 'weak_password') setError(passwordError(result.error.code))
          else if (result.error.code === 'email_address_invalid') setError('このメールアドレスでは登録できません。受信可能な別のアドレスをお使いください。')
          else setError('登録できませんでした。登録済みの方はログインしてください。')
        } else if (!result.data.session) setSent(true)
      } else {
        const result = mode === 'reset'
          ? await supabase.auth.resetPasswordForEmail(address, { redirectTo: origin })
          : await supabase.auth.signInWithOtp({ email: address, options: { emailRedirectTo: origin, shouldCreateUser: false } })
        if (result.error) setError('メールを送信できませんでした。時間をおいてお試しください。')
        else setSent(true)
      }
    } catch {
      setError(connectionError)
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="gate">
      <h1 className="gate__title">ともマップ</h1>
      <p className="gate__lead">友達とおすすめを共有する地図</p>
      <p className="hint">地図の表示範囲はOpenStreetMapに、周辺検索では入力中の検索語と地図中心のおおよその位置（現在地を含む場合があります）をGeoapifyに送ります。</p>
      {sent ? (
        <p className="gate__note" role="status">
          <b>{email.trim()}</b> に届くメールのリンクを開いて
          {mode === 'signup' ? '登録を完了してください。' : mode === 'reset' ? 'パスワードを設定してください。' : 'ログインしてください。'}
        </p>
      ) : (
        <>
          {regular ? (
            <div className="me__tabs auth-tabs" role="group" aria-label="アカウント">
              {(['login', 'signup'] as const).map((key) => (
                <button key={key} type="button" disabled={busy} aria-pressed={mode === key} onClick={() => changeMode(key)}>
                  {actions[key]}
                </button>
              ))}
            </div>
          ) : <h2 className="auth-subtitle">{mode === 'reset' ? 'パスワードの初回設定・再設定' : 'メールリンクでログイン'}</h2>}
          <form key={mode} method="post" onSubmit={submit} className="gate__form">
            <label>
              メールアドレス
              <input name="email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)}
                placeholder="you@umn.edu" autoComplete="username" />
            </label>
            {mode === 'login' && (
              <label>パスワード
                <input name="password" type="password" required autoComplete="current-password" />
              </label>
            )}
            {mode === 'signup' && <NewPasswordFields />}
            {mode === 'reset' && <p className="hint">登録済みのアドレスにパスワード設定用のリンクを送ります。</p>}
            {error && <p className="gate__error" role="alert">{error}</p>}
            <button className="gate__btn" disabled={busy}>{busy ? '処理中…' : actions[mode]}</button>
          </form>
        </>
      )}
      {!sent && mode === 'login' && (
        <>
          <button type="button" className="link" disabled={busy} onClick={() => changeMode('reset')}>パスワード未設定・お忘れの方</button>
          <button type="button" className="link" disabled={busy} onClick={() => changeMode('link')}>メールリンクでログイン</button>
        </>
      )}
      {(sent || !regular) && <button type="button" className="link" disabled={busy} onClick={() => changeMode('login')}>ログイン画面に戻る</button>}
    </main>
  )
}
