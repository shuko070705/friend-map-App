'use client'
import { createContext, useContext } from 'react'
import type { Friend } from '@/lib/types'

export type Group = { id: string; name: string; invite_code: string }
type Ctx = { me: string; group: Group; friends: Record<string, Friend>; reload: () => Promise<void> }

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
