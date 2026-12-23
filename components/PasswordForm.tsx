'use client'
import { useState, type FormEvent } from 'react'
import { supabase } from '@/lib/supabase'

export function NewPasswordFields() {
  return (
    <>
      <label>
        新しいパスワード（8文字以上）
        <input type="password" name="password" autoComplete="new-password" minLength={8} required />
      </label>
      <label>
        パスワードの確認
        <input type="password" name="confirmation" autoComplete="new-password" minLength={8} required />
      </label>
    </>
  )
}

export function passwordError(code?: string) {
  if (code === 'weak_password') return 'より長く、推測されにくいパスワードにしてください。'
  if (code === 'same_password') return '現在と異なるパスワードを入力してください。'
  if (code === 'reauthentication_needed' || code === 'session_not_found') {
    return 'ログインし直すか、ログイン画面からパスワードを再設定してください。'
  }
  return 'パスワードを保存できませんでした。時間をおいてもう一度お試しください。'
}

export default function PasswordForm({ recovery = false }: { recovery?: boolean }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (busy) return
    const form = e.currentTarget
    const fields = new FormData(form)
    const password = String(fields.get('password') ?? '')
    setSaved(false)
    if (password !== fields.get('confirmation')) {
      setError('パスワードが一致しません。')
      return
    }
    setBusy(true)
    setError('')
    try {
      const result = await supabase.auth.updateUser({ password })
      if (result.error) {
        setError(passwordError(result.error.code))
        return
      }
      form.reset()
      setSaved(true)
    } catch {
      setError('通信できませんでした。接続を確認してください。')
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="gate__form" method="post" onSubmit={submit}>
      {saved && <p className="hint" role="status">保存しました。次回からメールアドレスとパスワードでログインできます。</p>}
      {!(saved && recovery) && (
        <>
          <NewPasswordFields />
          {error && <p className="gate__error" role="alert">{error}</p>}
          <button className="gate__btn" disabled={busy}>{busy ? '保存中…' : 'パスワードを保存'}</button>
        </>
      )}
    </form>
  )
}
