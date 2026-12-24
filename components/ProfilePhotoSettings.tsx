'use client'
import { useEffect, useState } from 'react'
import { useGroup } from '@/lib/profiles'
import { updateAvatar } from '@/lib/data'
import { resizeImage } from '@/lib/image'
import Avatar from './Avatar'

export default function ProfilePhotoSettings() {
  const { me, friends, reload } = useGroup()
  const profile = friends[me]
  const [photo, setPhoto] = useState<Blob | null>(null)
  const [preview, setPreview] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')

  useEffect(() => {
    if (!photo) { setPreview(''); return }
    const url = URL.createObjectURL(photo)
    setPreview(url)
    return () => URL.revokeObjectURL(url)
  }, [photo])

  const choose = async (file: File) => {
    setBusy(true); setError(''); setMessage(''); setPhoto(null)
    try {
      const jpeg = await resizeImage(file, 320)
      // 変換に失敗した元ファイルは、撮影情報などが残るので送らない。
      if (jpeg === file || jpeg.type !== 'image/jpeg') {
        setError('写真を読み込めませんでした。JPEGかPNGの写真を選んでください。')
        return
      }
      setPhoto(jpeg)
    } finally {
      setBusy(false)
    }
  }

  const save = async (next: Blob | null) => {
    if (busy || profile?.avatar_path === undefined) return
    if (!next && !confirm('プロフィール写真を削除して絵文字に戻しますか？')) return
    setBusy(true); setMessage(''); setError('')
    try {
      const cleaned = await updateAvatar(me, profile.avatar_path, next)
      setPhoto(null)
      await reload()
      setMessage(cleaned ? 'プロフィール写真を変更しました。' : '変更しましたが、以前の写真を削除できませんでした。')
    } catch {
      setError('写真を変更できませんでした。通信状況を確認して、もう一度お試しください。')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="field profile-photo">
      <h2>プロフィール写真</h2>
      <div className="profile-photo__row">
        {preview ? <img className="avatar" src={preview} alt="保存前の写真" /> : <Avatar friend={profile} />}
        <label className="link">
          {profile?.avatar_path || photo ? '写真を変更' : '写真を選ぶ'}
          <input type="file" className="sr-only" accept="image/*" disabled={busy || profile?.avatar_path === undefined}
            onChange={(e) => {
              const file = e.target.files?.[0]
              e.target.value = ''
              if (file) choose(file)
            }} />
        </label>
        {photo ? (
          <button type="button" className="link" disabled={busy} onClick={() => setPhoto(null)}>キャンセル</button>
        ) : profile?.avatar_path && (
          <button type="button" className="link" disabled={busy} onClick={() => save(null)}>絵文字に戻す</button>
        )}
      </div>
      {photo && <button type="button" className="gate__btn" disabled={busy} onClick={() => save(photo)}>写真を保存</button>}
      <p className="hint">{profile && profile.avatar_path === undefined ? '写真の変更にはデータベースの設定が必要です。'
        : '友達全員と同じグループの人が、地図やプロフィールでこの写真を見られます。'}</p>
      {error && <p className="gate__error" role="alert">{error}</p>}
      <span className="hint" role="status">{busy ? '処理中…' : message}</span>
    </div>
  )
}
