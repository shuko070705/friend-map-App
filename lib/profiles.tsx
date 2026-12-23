'use client'
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import type { Friend } from './types'

export type Group = { id: string; name: string; invite_code: string }
type Ctx = {
  me: string
  friends: Record<string, Friend> // 自分と同じグループの人も含む、表示用のプロフィール
  friendIds: ReadonlySet<string> | null // 友達として追加した相手だけ
  profileError: string
  friendError: string
  reload: () => Promise<void>
}

function loadMessage(error: unknown) {
  // DB のメッセージ本文には個人情報が含まれる可能性があるので、コードだけを使う
  const code = error && typeof error === 'object' && 'code' in error ? error.code : ''
  if (code === '42501') return '読み取り権限がありません（42501）。'
  if (code === 'PGRST301' || code === 'PGRST303') return 'ログインし直してください。'
  if (code === '42703' || code === '42P01' || code === 'PGRST204' || code === 'PGRST205') {
    return `データベースの設定を確認してください（${code}）。`
  }
  if (typeof code === 'string' && /^(?:[A-Z0-9]{5}|PGRST\d{3})$/.test(code)) return `読み込みに失敗しました（${code}）。`
  return '通信状況を確認して再試行してください。'
}

// 設定の一部が読み込めなくても、ほかの情報は表示する。
export function useAccountQuery<T>(query: () => PromiseLike<{ data: T | null; error: unknown }>) {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState('')
  const latest = useRef(0)
  const reload = useCallback(async () => {
    const request = ++latest.current
    setError('')
    try {
      const result = await query()
      if (result.error) throw result.error
      if (request === latest.current) setData(result.data)
    } catch (e) {
      if (request !== latest.current) return
      setData(null)
      setError(loadMessage(e))
    }
  }, [query])
  useEffect(() => {
    reload()
    return () => { latest.current++ }
  }, [reload])
  return { data, error, reload }
}

const GroupContext = createContext<Ctx | null>(null)
export const GroupProvider = GroupContext.Provider

export function useGroup() {
  const v = useContext(GroupContext)
  if (!v) throw new Error('GroupProvider の外で useGroup が呼ばれました')
  return v
}

const UNKNOWN: Friend = { id: '?', name: 'だれか', face: '🙂', color: '#8895ad' }

/** friendId から友達（顔・色・名前）を引く関数を返す */
export function useFriend() {
  const { friends } = useGroup()
  return (id: string) => friends[id] ?? UNKNOWN
}
