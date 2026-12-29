'use client'
import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { CircleMarker, MapContainer, Marker, TileLayer, Tooltip, useMap, useMapEvents } from 'react-leaflet'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { CAMPUS_CENTER } from '@/lib/dummyData'
import type { LatLng, Place } from '@/lib/places'
import type { PlaceResults } from '@/lib/usePlaceSearch'
import { useFriend } from '@/lib/profiles'
import { GENRE_EMOJI, type Spot } from '@/lib/types'
import { downloadPhoto } from '@/lib/image'
import { supabase } from '@/lib/supabase'
import Avatar from './Avatar'

const SHEET_OFFSET_PX = 140 // ボトムシートで隠れる分だけピンを上にずらす

// 画面に入ったピンだけ取得し、正常に表示できる写真だけを絵文字に重ねる。
function PinPhoto({ path }: { path: string }) {
  const layer = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    const target = layer.current
    if (!target) return
    const controller = new AbortController()
    const { signal } = controller
    let url: string | undefined
    const load = async () => {
      const { data, error } = await downloadPhoto(supabase, 'photos', path, signal, 'thumb')
      if (signal.aborted || error || !data) return
      const image = new Image()
      image.alt = ''
      url = URL.createObjectURL(data)
      image.src = url
      await image.decode()
      if (!signal.aborted) target.replaceChildren(image)
    }
    const observer = new IntersectionObserver(([entry]) => {
      if (signal.aborted || !entry.isIntersecting) return
      observer.disconnect()
      void load().catch(() => { if (url) URL.revokeObjectURL(url) })
    })
    observer.observe(target)
    return () => {
      controller.abort()
      observer.disconnect()
      if (url) URL.revokeObjectURL(url)
    }
  }, [path])
  return <span ref={layer} className="pin__photo" />
}

function PinMarker({ spot, active, photoPath, onSelect }: {
  spot: Spot; active: boolean; photoPath?: string; onSelect: (s: Spot) => void
}) {
  const friendOf = useFriend()
  const first = friendOf(spot.posts[0].friendId)
  const hot = spot.posts.length >= 2
  // 選択・解除やプロフィール更新で Leaflet のアイコンや写真を作り直さない。
  const [host] = useState(() => document.createElement('div'))
  const icon = useMemo(() => L.divIcon({
    html: host, className: 'pin-wrap', iconSize: [60, 66], iconAnchor: [30, 62],
  }), [host])
  return (
    <Marker
      position={[spot.lat, spot.lng]}
      title={spot.name}
      alt={spot.name}
      icon={icon}
      zIndexOffset={active ? 1000 : spot.posts.length * 10}
      eventHandlers={{ click: () => onSelect(spot) }}
    >
      {createPortal(
        <div className={`pin ${hot ? 'pin--hot' : ''} ${active ? 'pin--active' : ''}`}>
          <span className="sr-only">{spot.name}、開拓者 {first.name}、投稿{spot.posts.length}件</span>
          <span className={`pin__cover pin__cover--${spot.genre}`} aria-hidden>
            {spot.genre === 'izakaya' ? '🍺' : GENRE_EMOJI[spot.genre]}
            {photoPath && <PinPhoto key={photoPath} path={photoPath} />}
          </span>
          <Avatar friend={first} />
          {hot && <span className="pin__count" aria-hidden>{spot.posts.length}</span>}
        </div>,
        host,
      )}
    </Marker>
  )
}

/** 選択中スポットへ地図を移動（シートの分だけ下にずらして表示） */
function FlyToActive({ spot }: { spot: LatLng | null }) {
  const map = useMap()
  useEffect(() => {
    if (!spot) return
    const zoom = Math.max(map.getZoom(), 16)
    const offset = Math.min(SHEET_OFFSET_PX, Math.max(0, map.getSize().y / 2 - 198))
    const p = map.project([spot.lat, spot.lng], zoom).add([0, offset])
    map.flyTo(map.unproject(p, zoom), zoom, { duration: 0.5 })
  }, [spot, map])
  return null
}

const manualIcon = L.divIcon({ className: 'manual-pin', html: '＋', iconSize: [36, 36], iconAnchor: [18, 41] })

function MapEvents({ onTap, initial, onCenter, onLocation, results, manual, onManual }: {
  initial: boolean
  onLocation: (point: L.LatLngTuple) => void
  onTap: () => void
  manual: LatLng | null
  onManual: (point: LatLng) => void
  onCenter: (point: LatLng) => void
  results: PlaceResults | null
}) {
  const map = useMapEvents({
    click: e => manual ? onManual(e.latlng.wrap()) : onTap(),
    moveend: ({ target }) => onCenter(target.getCenter().wrap()),
  })
  const placePin = useEffectEvent(onManual)
  useEffect(() => {
    const el = map.getContainer()
    const controller = new AbortController()
    const { signal } = controller
    let timer: number | undefined
    let moving = false
    let touching = false
    let held = false
    let start: Touch | undefined
    const background = (target: EventTarget | null) => target instanceof Element &&
      !target.closest('.leaflet-interactive, .leaflet-control, button, a')
    const cancel = () => { window.clearTimeout(timer); start = undefined }
    const move = () => { moving = true; cancel() }
    const stop = () => { moving = false }
    const begin = (event: TouchEvent) => {
      cancel()
      touching = true
      held = false
      if (moving || event.touches.length !== 1 || !background(event.target)) return
      const touch = event.touches[0]
      start = touch
      const bounds = el.getBoundingClientRect()
      const point = map.containerPointToLatLng([touch.clientX - bounds.left, touch.clientY - bounds.top])
      timer = window.setTimeout(() => { held = true; placePin(point.wrap()) }, 900)
    }
    const drift = (event: TouchEvent) => {
      const t = event.touches[0]
      if (start && (event.touches.length !== 1 || Math.hypot(t.clientX - start.clientX, t.clientY - start.clientY) > 8)) cancel()
    }
    const end = (event: TouchEvent) => {
      // 仮ピンの表示後、指を離したときの合成クリックで位置が変わるのを防ぐ。
      if (held && event.cancelable) event.preventDefault()
      held = false
      touching = event.touches.length > 0
      cancel()
    }
    const rightClick = ({ originalEvent: event, latlng }: L.LeafletMouseEvent) => {
      if (moving || touching || event.button !== 2 || !background(event.target)) return
      if ('pointerType' in event && event.pointerType === 'touch') return
      placePin(latlng.wrap())
    }
    el.addEventListener('touchstart', begin, { passive: true, signal })
    el.addEventListener('touchmove', drift, { passive: true, signal })
    el.addEventListener('touchend', end, { passive: false, signal })
    el.addEventListener('touchcancel', end, { signal })
    el.addEventListener('wheel', cancel, { passive: true, signal })
    document.addEventListener('visibilitychange', cancel, { signal })
    map.on('movestart zoomstart', move).on('moveend', stop).on('contextmenu', rightClick)
    return () => {
      cancel()
      controller.abort()
      map.off('movestart zoomstart', move).off('moveend', stop).off('contextmenu', rightClick)
    }
  }, [map])

  useEffect(() => {
    if (manual) map.panInside(manual, { paddingTopLeft: [24, 44], paddingBottomRight: [24, 165] })
  }, [map, manual])
  // 初回だけ、すでに許可された現在地を使用。地図操作後に遅れて届いた位置は無視する。
  useEffect(() => {
    if (!initial) return
    let cancelled = false
    const cancel = () => { cancelled = true }
    const fallback = () => { if (!cancelled) onCenter(map.getCenter().wrap()) }
    map.on('movestart', cancel)
    async function locate() {
      try {
        const permission = await navigator.permissions?.query({ name: 'geolocation' })
        if (permission?.state !== 'granted' || !navigator.geolocation) return fallback()
        if (cancelled) return
        navigator.geolocation.getCurrentPosition(({ coords }) => {
          if (cancelled) return
          const point: L.LatLngTuple = [coords.latitude, coords.longitude]
          onLocation(point)
          map.setView(point, map.getZoom(), { animate: false })
          onCenter(map.getCenter().wrap())
        }, fallback, { timeout: 5000, maximumAge: 30000 })
      } catch { fallback() }
    }
    void locate()
    return () => { cancel(); map.off('movestart', cancel) }
  }, [initial, map, onCenter, onLocation])

  useEffect(() => {
    if (!results?.places.length) return
    const bounds = L.latLngBounds(results.places.map((p): L.LatLngTuple => [p.lat, p.lng]))
    map.fitBounds(bounds, { maxZoom: 17, paddingTopLeft: [38, 160], paddingBottomRight: [38, 100], animate: false })
  }, [map, results])
  return null
}

function PlacePin({ place, number, selected, onPlace }: {
  place: Place; number: number; selected: boolean; onPlace: (place: Place) => void
}) {
  const icon = useMemo(() => L.divIcon({
    className: selected ? 'place-pin place-pin--selected' : 'place-pin',
    html: String(number), iconSize: [36, 36], iconAnchor: [18, 18],
  }), [number, selected])
  return (
    <Marker position={[place.lat, place.lng]} icon={icon} title={`${number} ${place.name}`} alt={place.name}
      zIndexOffset={selected ? 1800 : 1200} eventHandlers={{ click: () => onPlace(place) }}>
      <Tooltip direction="top" offset={[0, -18]}>{place.name}</Tooltip>
    </Marker>
  )
}

function LocateButton({ onFound }: { onFound: (point: L.LatLngTuple) => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const cancelled = useRef(false)
  useEffect(() => {
    cancelled.current = false
    return () => { cancelled.current = true }
  }, [])

  const locate = () => {
    if (!navigator.geolocation) {
      setError('このブラウザでは現在地を取得できません。')
      return
    }
    setError('')
    setBusy(true)
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        if (cancelled.current) return
        setBusy(false)
        onFound([coords.latitude, coords.longitude])
      },
      (e) => {
        if (cancelled.current) return
        setBusy(false)
        setError(e.code === 1 ? '現在地を表示するにはブラウザで位置情報を許可してください。'
          : '現在地を取得できませんでした。もう一度お試しください。')
      },
      { timeout: 10000, maximumAge: 30000, enableHighAccuracy: true },
    )
  }

  return (
    <div className="locate">
      {error && <div role="alert">{error}<button type="button" onClick={() => setError('')}>閉じる</button></div>}
      <button className="locate__button" type="button" onClick={locate} disabled={busy} aria-busy={busy}>
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="12" cy="12" r="7.5"/><circle cx="12" cy="12" r="3" fill="currentColor"/>
          <path d="M12 1v3m0 16v3M1 12h3m16 0h3"/>
        </svg>
        {busy ? '取得中…' : '現在地'}
      </button>
    </div>
  )
}

type Props = {
  spots: Spot[]
  manual: LatLng | null
  onManual: (point: LatLng) => void
  center: LatLng | null
  onCenter: (point: LatLng) => void
  results: PlaceResults | null
  selected: Place | null
  onPlace: (place: Place) => void
  onLocate: () => void
  activeId: string | null
  onSelect: (s: Spot) => void
  onBackgroundTap: () => void
}

export default function MapView({ spots, activeId, onSelect, onBackgroundTap, center, onCenter, results, selected, onPlace, onLocate, manual, onManual }: Props) {
  const active = spots.find((s) => s.id === activeId) ?? null
  const map = useRef<L.Map>(null)
  const [location, setLocation] = useState<L.LatLngTuple | null>(null)
  return (
    <>
      <MapContainer ref={map} center={center ?? CAMPUS_CENTER} zoom={16} zoomControl={false} tapHold={false} className="map">
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
          url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
        />
        <MapEvents onTap={onBackgroundTap} initial={!center && !manual} onCenter={onCenter} onLocation={setLocation}
          results={results} manual={manual} onManual={onManual} />
        {manual && <Marker position={manual} icon={manualIcon} interactive={false} keyboard={false} zIndexOffset={3000} />}
        <FlyToActive spot={selected ?? active} />
        {location && (
          <CircleMarker center={location} radius={8} pathOptions={{ color: '#fff', weight: 3, fillColor: '#2f5bff', fillOpacity: 1 }}>
            <Tooltip permanent direction="bottom">現在地</Tooltip>
          </CircleMarker>
        )}
        {/* 現在地を確認中の仮の地図では、写真の取得を始めない。 */}
        {spots.map((s) => (
          <PinMarker key={s.id} spot={s} active={s.id === activeId}
            photoPath={center ? s.photoPath : undefined} onSelect={manual ? onManual : onSelect} />
        ))}
        {results?.places.map((place, i) => (
          <PlacePin key={i} place={place} number={i + 1} selected={place === selected} onPlace={onPlace} />
        ))}
      </MapContainer>
      {!active && !selected && !manual && <LocateButton onFound={(point) => {
        onLocate()
        setLocation(point)
        map.current?.setView(point, Math.max(map.current.getZoom(), 16), { animate: false })
      }} />}
    </>
  )
}
