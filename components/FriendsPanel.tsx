'use client'
import { useEffect, useState, type FormEvent } from 'react'
import { supabase } from '@/lib/supabase'
import { useAccountQuery, useGroup } from '@/lib/profiles'
import PasswordForm from './PasswordForm'
import Avatar from './Avatar'
import ProfilePhotoSettings from './ProfilePhotoSettings'

type Network = {
  code: string
  suffix: string
  requests: {
    id: string; outgoing: boolean; person: string | null; suffix: string | null
    groupId: string | null; groupName: string | null
  }[]
  groups: {
    id: string; name: string; admin: boolean; invite: string | null; expires: string | null; members: string[]
  }[]
}
async function readNetwork() {
  const { data, error } = await supabase.rpc('network_settings')
  const network: Network | null = data
  if (!network?.code || !Array.isArray(network.groups) || !Array.isArray(network.requests)) {
    return { data: null, error: error ?? new Error('設定を取得できませんでした。') }
  }
  return { data: network, error }
}
const requestErrors: Record<string, string> = {
  invalid: 'コードが無効か、有効期限が切れています。',
  self: '自分には申請できません。',
  already: 'すでに友達か、参加中のグループです。',
  pending_or_recent: '申請中か、拒否・取消から24時間以内です。',
  limited: '申請は5秒に1回、15分で10回までです。時間をおいてください。',
}

function LoadError({ label, message, retry }: { label: string; message: string; retry: () => void }) {
  return (
    <p className="gate__error" role="alert">
      {label}　{message}
      <button className="link" type="button" onClick={retry}>再試行</button>
    </p>
  )
}

type Props = { onChanged: () => Promise<void>; onProfile?: (id: string) => void }

export default function FriendsPanel({ onChanged, onProfile }: Props) {
  const { me, friends, friendIds, profileError, friendError, reload } = useGroup()
  const { data: network, error: networkError, reload: refreshNetwork } = useAccountQuery(readNetwork)
  const myCode = network?.code
  useEffect(() => {
    const update = () => { if (!document.hidden) void refreshNetwork() }
    document.addEventListener('visibilitychange', update)
    return () => document.removeEventListener('visibilitychange', update)
  }, [refreshNetwork])
  const [code, setCode] = useState('')
  const [name, setName] = useState('')
  const [invite, setInvite] = useState('')
  const [groupName, setGroupName] = useState('')
  const [msg, setMsg] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [passwordOpen, setPasswordOpen] = useState(false)
  const myProfile = friends[me]

  const signOut = async () => {
    if (busy) return
    setBusy(true)
    setErr('')
    setMsg('')
    try {
      const { error } = await supabase.auth.signOut({ scope: 'global' })
      if (error) throw error
      // 成功時は AuthGate の SIGNED_OUT 通知で画面を切り替える。
    } catch {
      setErr('ログアウトが完了していません。通信を確認して、もう一度ログアウトしてください。')
    } finally {
      setBusy(false)
    }
  }

  const act = async (fn: (() => PromiseLike<{ data?: unknown; error: { message: string } | null }>) | null, ok: string, request = false) => {
    if (busy) return false
    setBusy(true); setErr(''); setMsg('')
    try {
      const { data, error } = fn ? await fn() : { data: null, error: null }
      if (error) {
        setErr(error.message === 'transfer first' ? '先に別のメンバーに管理者を引き継いでください。'
          : '変更できませんでした。申請や権限が変わっていないか確認してください。')
        await refreshNetwork()
        return false
      }
      if (request && data !== 'sent') {
        setErr(typeof data === 'string' && requestErrors[data] || '申請を確認できません。')
        return false
      }
      await Promise.all([refreshNetwork(), onChanged()])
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
    if (network) act(() => supabase.rpc('add_friend', { code: code.trim() }), '友達申請を送りました', true).then((ok) => { if (ok) setCode('') })
  }
  const respond = (id: string, decision: 'approve' | 'reject' | 'cancel') => {
    const label = { approve: '承認', reject: '拒否', cancel: '取消' }[decision]
    if (decision === 'approve' || confirm('申請を' + label + 'しますか？ 再申請は24時間後からです。')) {
      act(() => supabase.rpc('respond_request', { request_id: id, decision }), '申請を' + label + 'しました')
    }
  }
  const manage = (gid: string, action: 'leave' | 'renew' | 'revoke' | 'remove' | 'transfer', target: string | null = null) => {
    const member = target && friends[target]?.name
    const question = {
      leave: '退出しますか？ 自分の投稿はこのグループへの共有から外れます。',
      renew: '7日間有効な招待コードを発行しますか？ 古いコードと未承認の申請は無効になります。',
      revoke: '招待コードと未承認の参加申請を無効にしますか？',
      remove: member + 'さんをメンバーから外しますか？ ほかの共有先には影響しません。',
      transfer: member + 'さんに管理者を引き継ぎますか？ 招待コードと未承認の申請は無効になります。',
    }
    if (confirm(question[action])) {
      act(() => supabase.rpc('manage_group', { gid, action, target }), action === 'leave' ? 'グループを退出しました' : 'グループを更新しました')
    }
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
      <div className="field network">
        <div className="network__line">
          <h2>申請（{network?.requests.length ?? 0}件）</h2>
          <button className="link" type="button" disabled={busy} onClick={() => act(null, '最新の情報に更新しました')}>更新</button>
        </div>
        {networkError && <LoadError label="申請・コード" message={networkError} retry={refreshNetwork} />}
        {network && <p className="hint">あなたの確認番号は {network.suffix} です。承認前に相手の名前と確認番号を照合してください。承認すると過去の共有投稿も見られます。</p>}
        {network?.requests.map((r) => (
          <div key={r.id} className="network__request">
            <small>{r.groupId ? '参加申請 ・ ' + r.groupName : '友達申請'}　{r.outgoing ? '送信済み' : '受信'}</small>
            {r.person && <strong>{r.person}（{r.suffix}）</strong>}
            <div className="network__line">
              {r.outgoing ? <button type="button" className="link" disabled={busy} onClick={() => respond(r.id, 'cancel')}>申請取消</button> : (
                <>
                  <button type="button" className="gate__btn" disabled={busy} onClick={() => respond(r.id, 'approve')}>承認</button>
                  <button type="button" className="link" disabled={busy} onClick={() => respond(r.id, 'reject')}>拒否</button>
                </>
              )}
            </div>
          </div>
        ))}
      </div>
      <div className="field network">
        <h2>友達コード</h2>
        <p className="hint">タップしてコピーし、友達にだけ送ってください。承認するまで友達にはなりません。</p>
        <button type="button" className="code" disabled={!myCode || busy} onClick={() => myCode && copy(myCode)}>{myCode ?? '…'}</button>
        <button type="button" className="link" disabled={!myCode || busy} onClick={() => {
          if (confirm('再発行しますか？ 古いコードと届いている友達申請は無効になります。今の友達はそのままです。')) {
            act(() => supabase.rpc('renew_friend_code'), '友達コードを再発行しました')
          }
        }}>友達コードを再発行</button>
      </div>

      <form className="field gate__form" onSubmit={addFriend}>
        <label>
          友達のコード
          <input value={code} onChange={(e) => setCode(e.target.value)} placeholder="16文字のコード" autoCapitalize="none" autoComplete="off" maxLength={64} required />
        </label>
        <button className="gate__btn" disabled={!network || busy || !code.trim()}>友達申請を送る</button>
      </form>

      <div className="field">
        <h2>友達{friendIds && `（${friendIds.size}人）`}</h2>
        {friendError && <LoadError label="友達一覧" message={friendError} retry={reload} />}
        {friendIds?.size === 0 && <p className="hint">まだ友達がいません。コードを交換して追加しましょう。</p>}
        <ul className="friends">
          {friendIds && Array.from(friendIds, (id) => (
            <li key={id}>
              <button type="button" className="friend-link" aria-haspopup={onProfile ? 'dialog' : undefined} disabled={!onProfile || busy || !friends[id]} onClick={() => onProfile?.(id)}>
                <Avatar friend={friends[id]} />
                {friends[id]?.name ?? (profileError ? '名前を取得できません' : '読み込み中…')}
                {onProfile && <span className="me__arrow" aria-hidden />}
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
        {network?.groups.length === 0 && <p className="hint">まだ参加しているグループはありません。招待コードで参加申請するか、新しいグループを作成できます。</p>}
        <p className="hint">参加すると、そのグループに共有された過去の投稿や写真も見られます。グループに入らなくても友達の追加や投稿ができます。</p>
        {network?.groups.map((group) => (
          <div className="group-row network" key={group.id}>
            <strong>{group.name}{group.admin && '（管理者）'}</strong>
            <button className="link" type="button" disabled={busy} onClick={() => manage(group.id, 'leave')}>退出</button>
            {group.admin && (
              <div className="network__admin">
                {group.invite && group.expires ? (
                  <>
                    <button className="group-code" type="button" disabled={busy} onClick={() => group.invite && copy(group.invite)}>
                      招待コードをコピー<br /><b>{group.invite}</b>
                    </button>
                    <small>期限　{new Date(group.expires).toLocaleString('ja-JP')}</small>
                  </>
                ) : <p className="hint">有効な招待コードはありません。</p>}
                <div className="network__line">
                  <button className="link" type="button" disabled={busy} onClick={() => manage(group.id, 'renew')}>
                    {group.invite ? '再発行' : '招待コードを発行'}（7日間）
                  </button>
                  {group.invite && <button className="link" type="button" disabled={busy} onClick={() => manage(group.id, 'revoke')}>失効</button>}
                </div>
                <details>
                  <summary>メンバー管理（{group.members.length}人）</summary>
                  {group.members.filter(id => id !== me).map(id => (
                    <div className="network__member" key={id}>
                      <strong>{friends[id]?.name ?? '名前を取得できません'}（{id.slice(-6)}）</strong>
                      <div className="network__line">
                        <button type="button" className="link" disabled={busy || !friends[id]} onClick={() => manage(group.id, 'transfer', id)}>管理者を引き継ぐ</button>
                        <button type="button" className="link" disabled={busy || !friends[id]} onClick={() => manage(group.id, 'remove', id)}>外す</button>
                      </div>
                    </div>
                  ))}
                </details>
              </div>
            )}
          </div>
        ))}
        <form className="gate__form" onSubmit={async (e) => {
          e.preventDefault()
          if (network && await act(() => supabase.rpc('join_group', { code: invite.trim() }), '管理者に参加申請を送りました', true)) setInvite('')
        }}>
          <label>グループの招待コード
            <input value={invite} onChange={(e) => setInvite(e.target.value)} placeholder="16文字のコード" autoCapitalize="none" autoComplete="off" maxLength={64} required />
          </label>
          <button className="gate__btn" disabled={!network || busy || !invite.trim()}>参加申請を送る</button>
        </form>
        <form className="gate__form" onSubmit={async (e) => {
          e.preventDefault()
          if (await act(() => supabase.rpc('create_group', { group_name: groupName.trim() }), 'グループを作成しました')) setGroupName('')
        }}>
          <label>新しいグループ名
            <input value={groupName} onChange={(e) => setGroupName(e.target.value)} placeholder="例: 〇〇サークル" maxLength={40} required />
          </label>
          <button className="gate__btn gate__btn--sub" disabled={!network || busy || !groupName.trim()}>グループを作成</button>
        </form>
      </div>

      {err && <p className="settings-notice gate__error" role="alert">{err}</p>}
      {msg && <p className="settings-notice hint" role="status">{msg}</p>}
      <div className="field">
        <button type="button" className="gate__btn gate__btn--sub" disabled={busy} onClick={signOut}>ログアウト</button>
      </div>
    </>
  )
}
