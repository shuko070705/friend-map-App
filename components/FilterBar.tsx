'use client'
import type { FilterKey, Spot } from '@/lib/types'

const FILTERS: { key: FilterKey; label: string }[] = [
  { key: 'all', label: 'すべて' },
  { key: 'wanted', label: '♡ 行きたい' },
  { key: 'lunch', label: 'ランチ' },
  { key: 'drink', label: '飲み・2次会' },
  { key: 'cafe', label: 'カフェ' },
  { key: 'cheap', label: '$10以下' },
]

export function matchesFilter(spot: Spot, f: FilterKey, me: string) {
  if (f === 'all') return true
  if (f === 'wanted') return spot.wantedBy.includes(me)
  if (f === 'cheap') return spot.budgetMax <= 10
  return spot.scenes.includes(f)
}

export default function FilterBar({ value, onChange }: { value: FilterKey; onChange: (f: FilterKey) => void }) {
  return (
    <div className="filters" role="tablist" aria-label="絞り込み">
      {FILTERS.map((f) => (
        <button key={f.key} role="tab" aria-selected={value === f.key} className="chip" onClick={() => onChange(f.key)}>
          {f.label}
        </button>
      ))}
    </div>
  )
}
