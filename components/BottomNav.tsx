'use client'
import { useGroup } from '@/lib/profiles'
import Avatar from './Avatar'
export type Tab = 'map' | 'me'

type Props = { tab: Tab; onChange: (t: Tab) => void; onPost: () => void; selected: boolean }

export default function BottomNav({ tab, onChange, onPost, selected }: Props) {
  const { friends, me } = useGroup()
  return (
    <nav className="nav" aria-label="メインメニュー">
      <button className="nav__item" aria-current={tab === 'map'} onClick={() => onChange('map')}>
        <span aria-hidden>🗺️</span>マップ
      </button>
      <button className="nav__post" aria-label={selected ? '選んだ店に投稿する' : '地図で投稿する店を探す'} onClick={onPost}>＋</button>
      <button className="nav__item" aria-current={tab === 'me'} onClick={() => onChange('me')}>
        <Avatar friend={friends[me]} />マイページ
      </button>
    </nav>
  )
}
