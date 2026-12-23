'use client'
export type Tab = 'map' | 'post' | 'me'

export default function BottomNav({ tab, onChange }: { tab: Tab; onChange: (t: Tab) => void }) {
  return (
    <nav className="nav" aria-label="メインメニュー">
      <button className="nav__item" aria-current={tab === 'map'} onClick={() => onChange('map')}>
        <span aria-hidden>🗺️</span>マップ
      </button>
      <button className="nav__post" aria-label="投稿する" onClick={() => onChange('post')}>＋</button>
      <button className="nav__item" aria-current={tab === 'me'} onClick={() => onChange('me')}>
        <span aria-hidden>🙂</span>マイページ
      </button>
    </nav>
  )
}
