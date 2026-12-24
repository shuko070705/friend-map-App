'use client'
import { useCallback, useState, type FormEvent } from 'react'
import { supabase } from '@/lib/supabase'
import { useAccountQuery, useGroup, type Group } from '@/lib/profiles'
import PasswordForm from './PasswordForm'
import Avatar from './Avatar'
import ProfilePhotoSettings from './ProfilePhotoSettings'

const readGroups = () => supabase.from('groups').select('id,name,invite_code').order('name').returns<Group[]>()

function LoadError({ label, message, retry }: { label: string; message: string; retry: () => void }) {
  return (
    <p className="gate__error" role="alert">
      {label}　{message}
      <button className="link" type="button" onClick={retry}>再試行</button>
    </p>
  )
}

type Props = { onChanged: () => Promise<void>; onProfile: (id: string) => void }

export default function FriendsPanel({ onChanged, onProfile }: Props) {
  const { me, friends, friendIds, profileError, friendError, reload } = useGroup()
  const groups = useAccountQuery(readGroups)
  const friendCode = useAccountQuery(useCallback(() =>
    supabase.from('profiles').select('friend_code').eq('id', me).returns<{ friend_code: string }[]>(), [me]))
  const myCode = friendCode.data?.[0]?.friend_code
  const [code, setCode] = useState('')
  const [name, setName] = useState('')
  const [invite, setInvite] = useState('')
  const [groupName, setGroupName] = useState('')
  const [msg, setMsg] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [passwordOpen, setPasswordOpen] = useState(false)
  const myProfile = friends[me]

  const act = async (fn: () => PromiseLike<{ error: { message: string } | null }>, ok: string) => {
    setBusy(true); setErr(''); setMsg('')
    try {
      const { error } = await fn()
      if (error) {
        setErr(error.message === 'invalid code' ? 'コードが見つかりません' : error.message === 'self' ? '自分のコードです' : '変更できませんでした。もう一度お試しください。')
        return false
      }
      await Promise.all([groups.reload(), onChanged()])
      setMsg(ok)
      return true
    } catch {
      setErr('最新の情報を確認できません。ページを再読み込みしてください。')
      return false
    } finally {
      setBusy(false)
    }
  }

  const addFriend = (e: FormEvent) => {
    e.preventDefault()
    act(() => supabase.rpc('add_friend', { code }), '友達に追加しました').then((ok) => { if (ok) setCode('') })
  }
  const rename = (e: FormEvent) => {
    e.preventDefault()
    act(() => supabase.from('profiles').update({ name: name.trim() }).eq('id', me), '名前を変更しました').then((ok) => { if (ok) setName('') })
  }
  const copy = async (text: string) => {
    setErr(''); setMsg('')
    try {
      await navigator.clipboard.writeText(text)
      setMsg('コピーしました')
    } catch {
      setErr('コードをコピーできませんでした。')
    }
  }

  return (
    <>
      <ProfilePhotoSettings />
      <div className="field">
        <h2>友達コード（友達追加用）</h2>
        <p className="hint">このコードを教えた人は、あなたを友達に追加できます。友達にだけ送ってください。</p>
        {friendCode.error || (friendCode.data && !myCode) ? (
          <LoadError label="友達コード" message={friendCode.error || '自分のコードが見つかりません。'} retry={friendCode.reload} />
        ) : (
          <button className="code" disabled={!myCode} onClick={() => myCode && copy(myCode)}>{myCode ?? '…'}</button>
        )}
      </div>

      <form className="field gate__form" onSubmit={addFriend}>
        <label>
          友達のコードを入れて追加
          <input value={code} onChange={(e) => setCode(e.target.value)} placeholder="例: a1b2c3d4" required />
        </label>
        <button className="gate__btn" disabled={busy}>友達に追加</button>
      </form>

      <div className="field">
        <h2>友達{friendIds && `（${friendIds.size}人）`}</h2>
        {friendError && <LoadError label="友達一覧" message={friendError} retry={reload} />}
        {friendIds?.size === 0 && <p className="hint">まだ友達がいません。コードを交換して追加しましょう。</p>}
        <ul className="friends">
          {friendIds && Array.from(friendIds, (id) => (
            <li key={id}>
              <button type="button" className="friend-link" aria-haspopup="dialog" disabled={busy || !friends[id]} onClick={() => onProfile(id)}>
                <Avatar friend={friends[id]} />
                {friends[id]?.name ?? (profileError ? '名前を取得できません' : '読み込み中…')}
                <span className="me__arrow" aria-hidden />
              </button>
              <button className="link" disabled={busy} onClick={() => { if (confirm('友達を解除しますか？')) act(() => supabase.rpc('remove_friend', { target: id }), '友達を解除しました') }}>解除</button>
            </li>
          ))}
        </ul>
      </div>

      <form className="field gate__form" onSubmit={rename}>
        <label>
          表示名を変える
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder={myProfile?.name} maxLength={20} required />
        </label>
        <button className="gate__btn gate__btn--sub" disabled={busy || !name.trim()}>変更する</button>
      </form>

      <div className="field">
        <button className="gate__btn gate__btn--sub" type="button" aria-expanded={passwordOpen}
          onClick={() => setPasswordOpen(!passwordOpen)}>
          {passwordOpen ? 'パスワード設定を閉じる' : 'パスワードを設定・変更'}
        </button>
        {passwordOpen ? <PasswordForm /> : <p className="hint">設定すると、次回からメールを開かずログインできます。</p>}
      </div>

      <div className="field">
        <h2>グループ（任意）</h2>
        <p className="hint">参加すると、そのグループに共有された過去の投稿や写真も見られます。グループに入らなくても友達の追加や投稿ができます。</p>
        {groups.error && <LoadError label="グループ一覧" message={groups.error} retry={groups.reload} />}
        {groups.data?.map((group) => (
          <div className="group-row" key={group.id}>
            <strong>{group.name}</strong>
            <button className="link" type="button" disabled={busy} onClick={() => {
              if (confirm(`「${group.name}」を退出しますか？ 友達との共有は続きます。`)) {
                act(() => supabase.from('group_members').delete().eq('group_id', group.id).eq('user_id', me), 'グループを退出しました')
              }
            }}>退出</button>
            <button className="group-code" type="button" onClick={() => copy(group.invite_code)}>
              招待コード <b>{group.invite_code}</b> をコピー
            </button>
          </div>
        ))}
        <form className="gate__form" onSubmit={async (e) => {
          e.preventDefault()
          if (await act(() => supabase.rpc('join_group', { code: invite.trim() }), 'グループに参加しました')) setInvite('')
        }}>
          <label>グループの招待コード
            <input value={invite} onChange={(e) => setInvite(e.target.value)} placeholder="招待コードを入力" required />
          </label>
          <button className="gate__btn" disabled={busy || !invite.trim()}>グループに参加</button>
        </form>
        <form className="gate__form" onSubmit={async (e) => {
          e.preventDefault()
          if (await act(() => supabase.rpc('create_group', { group_name: groupName.trim() }), 'グループを作成しました')) setGroupName('')
        }}>
          <label>新しいグループ名
            <input value={groupName} onChange={(e) => setGroupName(e.target.value)} placeholder="例: 〇〇サークル" required />
          </label>
          <button className="gate__btn gate__btn--sub" disabled={busy || !groupName.trim()}>グループを作成</button>
        </form>
      </div>

      {err && <p className="settings-notice gate__error" role="alert">{err}</p>}
      {msg && <p className="settings-notice hint" role="status">{msg}</p>}
      <div className="field">
        <button className="gate__btn gate__btn--sub" onClick={() => supabase.auth.signOut()}>ログアウト</button>
      </div>
    </>
  )
}
