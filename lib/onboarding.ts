import type { Spot } from './types'

// 保存するのは画面の位置だけ。投稿数は毎回 RLS を通った取得結果から求める。
export type Step = 'profile' | number | 'post' | 'done'

export function postedSpotCount(spots: Spot[], me: string) {
  return new Set(spots.filter(s => s.posts.some(p => p.friendId === me)).map(s => s.id)).size
}

const key = (me: string) => 'tomo-map:onboarding:v1:' + me

export function readStep(me: string): Step {
  try {
    const value = localStorage.getItem(key(me))
    if (value === 'done' || value === 'post') return value
    if (value && /^[1-5]$/.test(value)) return Number(value)
  } catch { /* 保存できない端末でも通常の投稿確認を行う */ }
  return 'profile'
}

export function rememberStep(me: string, step: Step) {
  try {
    localStorage.setItem(key(me), String(step))
  } catch { /* 今回の進行は React の状態で保持する */ }
}
