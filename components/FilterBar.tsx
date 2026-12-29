'use client'
import { useRef, useState } from 'react'
import { CUISINES, FOOD_TAGS, NO_FOOD_FILTERS, type FoodFilters } from '@/lib/food'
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

function toggle<T>(values: T[], value: T) {
  return values.includes(value) ? values.filter(v => v !== value) : [...values, value]
}

export function FoodChoices({ value, onChange }: { value: FoodFilters; onChange: (next: FoodFilters) => void }) {
  const [more, setMore] = useState(false)
  return (
    <div className="food-choices">
      <h2>料理ジャンル <small>Cuisine</small></h2>
      <div className="chips" role="group" aria-label="料理ジャンル">
        {CUISINES.map((c, i) => (more || i < 6 || value.cuisines.includes(c)) && (
          <button key={c} type="button" className="chip" aria-pressed={value.cuisines.includes(c)}
            onClick={() => onChange({ ...value, cuisines: toggle(value.cuisines, c) })}>{c}</button>
        ))}
        <button type="button" className="link" aria-expanded={more} onClick={() => setMore(!more)}>
          {more ? '折りたたむ' : 'もっと見る'}
        </button>
      </div>
      <h2>食事の特徴 <small>Food Tags</small></h2>
      <div className="chips" role="group" aria-label="食事の特徴">
        {FOOD_TAGS.map(t => (
          <button key={t} type="button" className="chip" aria-pressed={value.foodTags.includes(t)}
            onClick={() => onChange({ ...value, foodTags: toggle(value.foodTags, t) })}>{t}</button>
        ))}
      </div>
      <p className="hint">食事の特徴は投稿者の感想です。認証や安全性を保証するものではありません。必要な場合はお店にご確認ください。</p>
    </div>
  )
}

type Props = {
  value: FilterKey
  onChange: (f: FilterKey) => void
  food: FoodFilters
  onFood: (next: FoodFilters) => void
}

export default function FilterBar({ value, onChange, food, onFood }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [draft, setDraft] = useState<FoodFilters | null>(null)
  const applied = [...food.cuisines, ...food.foodTags]
  const remove = (label: string) => onFood({
    cuisines: food.cuisines.filter(c => c !== label),
    foodTags: food.foodTags.filter(t => t !== label),
  })
  return (
    <>
      <div className="filters">
        <button type="button" className="chip filter-open" aria-haspopup="dialog"
          onClick={() => { setDraft(food); dialog.current?.showModal() }}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7h4m4 0h10M3 17h10m4 0h4"/><circle cx="9" cy="7" r="2"/><circle cx="15" cy="17" r="2"/></svg>
          絞り込み{applied.length > 0 && <span>{applied.length}</span>}
        </button>
        <div className="filter-tabs" role="tablist" aria-label="絞り込み">
          {FILTERS.map(f => (
            <button key={f.key} type="button" role="tab" aria-selected={value === f.key} className="chip" onClick={() => onChange(f.key)}>
              {f.label}
            </button>
          ))}
        </div>
      </div>
      {applied.length > 0 && (
        <div className="filters applied" role="group" aria-label="適用中の条件">
          {applied.map(label => (
            <button key={label} type="button" className="chip" aria-label={label + 'を解除'} onClick={() => remove(label)}>
              {label} <span aria-hidden>×</span>
            </button>
          ))}
        </div>
      )}
      <dialog ref={dialog} className="post composer food-sheet" aria-labelledby="food-heading" onClose={() => setDraft(null)}>
        <header className="composer__bar">
          <h1 className="post__title" id="food-heading">絞り込み</h1>
          <button type="button" className="link" onClick={() => dialog.current?.close()}>キャンセル</button>
        </header>
        <p className="hint">各項目は複数選択できます。食事の特徴を選ぶと、投稿済みのお店だけが対象です。</p>
        {draft && <FoodChoices value={draft} onChange={setDraft} />}
        <div className="post__submit">
          <button type="button" className="link" onClick={() => { onFood(NO_FOOD_FILTERS); dialog.current?.close() }}>リセット</button>
          <button type="button" className="gate__btn" onClick={() => { if (draft) onFood(draft); dialog.current?.close() }}>適用</button>
        </div>
      </dialog>
    </>
  )
}
