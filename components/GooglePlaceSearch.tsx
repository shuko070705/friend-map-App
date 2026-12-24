'use client'
import Script from 'next/script'
import { useEffect, useRef, useState } from 'react'
import { NAME_RADII, NEARBY_RADII, searchBounds, type LatLng } from '@/lib/places'

// Google Cloud でウェブサイトと利用 API を制限したブラウザ用キーだけを使う。
const browserKey = process.env.NEXT_PUBLIC_GOOGLE_MAPS_BROWSER_KEY?.trim()

type Props = { origin: LatLng; query: string }

export default function GooglePlaceSearch({ origin, query }: Props) {
  const [open, setOpen] = useState(false)
  if (!browserKey) return null

  return (
    <>
      <button type="button" aria-haspopup="dialog" onClick={() => setOpen(true)}>Googleで探す</button>
      {open && (
        <Results origin={origin} query={query.trim()} onClose={() => setOpen(false)} />
      )}
    </>
  )
}

function Results({ origin, query, onClose }: Props & { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const host = useRef<HTMLDivElement>(null)
  const [ready, setReady] = useState(false)
  const [status, setStatus] = useState<'loading' | 'loaded' | 'empty' | 'error'>('loading')
  const [mapsUrl, setMapsUrl] = useState('')

  useEffect(() => {
    const el = dialog.current
    if (!el) return
    el.showModal()
    return () => el.close()
  }, [])

  useEffect(() => {
    if (status !== 'loading') return
    const timeout = window.setTimeout(() => setStatus('error'), 18000)
    return () => window.clearTimeout(timeout)
  }, [status])

  useEffect(() => {
    const container = host.current
    if (!container || !ready) return
    const search = document.createElement('gmp-place-search') as HTMLElement & { places?: unknown[] }
    search.setAttribute('selectable', '')
    const request = document.createElement(query ? 'gmp-place-text-search-request' : 'gmp-place-nearby-search-request')
    request.setAttribute('max-result-count', '12')
    if (query) {
      const { south, west, north, east } = searchBounds(origin, NAME_RADII[1])
      request.setAttribute('location-restriction', `${south},${west}|${north},${east}`)
      request.setAttribute('text-query', query)
    } else {
      request.setAttribute('included-types', 'restaurant cafe bakery bar ice_cream_shop')
      request.setAttribute('rank-preference', 'distance')
      request.setAttribute('location-restriction', `${NEARBY_RADII[1]}@${origin.lat},${origin.lng}`)
    }

    // Google の表示と出典は公式部品に任せ、投稿用の Place や DB には転記しない。
    search.addEventListener('gmp-load', () => setStatus(search.places?.length ? 'loaded' : 'empty'))
    search.addEventListener('gmp-error', () => setStatus('error'))
    search.addEventListener('gmp-select', (event) => {
      const { place } = event as Event & { place?: { id?: string; location?: { lat(): number; lng(): number } } }
      if (!place?.id) return
      const point = place.location
      const params = new URLSearchParams({
        api: '1', query: point ? `${point.lat()},${point.lng()}` : query || '飲食店', query_place_id: place.id,
      })
      const url = `https://www.google.com/maps/search/?${params}`
      setMapsUrl(url)
      window.open(url, '_blank', 'noopener,noreferrer')
    })
    search.append(document.createElement('gmp-place-standard-content'), request)
    container.replaceChildren(search)
    return () => search.remove()
  }, [origin, query, ready])

  return (
    <dialog className="activity google-places" aria-labelledby="google-title" ref={dialog} onCancel={onClose}>
      <Script id="places-ui-kit"
        src={`https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(browserKey ?? '')}&v=weekly&libraries=places&language=ja`}
        onReady={() => setReady(true)} onError={() => setStatus('error')} />
      <header className="activity__bar">
        <h2 id="google-title">{query ? `「${query}」の検索結果` : '周辺の飲食店'}</h2>
        <button className="activity__close" type="button" onClick={onClose} aria-label="閉じる">✕</button>
      </header>
      <p className="hint" role="status">
        {status === 'loading' ? 'Google で検索中…'
          : status === 'error' ? 'Google の検索を利用できません。閉じて通常の検索をお試しください。'
          : status === 'empty' ? 'Google でお店が見つかりませんでした。'
          : 'お店を選ぶと Google マップが新しいタブで開きます。'}
        {mapsUrl && <a href={mapsUrl} rel="noopener noreferrer" target="_blank">選んだお店をもう一度開く ↗</a>}
      </p>
      <div className="google-places__results" ref={host} />
    </dialog>
  )
}
