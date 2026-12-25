'use client'
import { useEffect, useMemo, useRef, useState } from 'react'
import { CircleMarker, MapContainer, Marker, TileLayer, Tooltip, useMap, useMapEvents } from 'react-leaflet'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { CAMPUS_CENTER } from '@/lib/dummyData'
import type { LatLng, Place } from '@/lib/places'
import type { PlaceResults } from '@/lib/usePlaceSearch'
import { useFriend } from '@/lib/profiles'
import { GENRE_EMOJI, type Friend, type Spot } from '@/lib/types'

const SHEET_OFFSET_PX = 140 // ボトムシートで隠れる分だけピンを上にずらす

function pinIcon(spot: Spot, active: boolean, first: Friend) {
  const hot = spot.posts.length >= 2 // 複数人のおすすめは大きく目立たせる
  const html = document.createElement('div')
  html.className = `pin ${hot ? 'pin--hot' : ''} ${active ? 'pin--active' : ''}`
  const face = document.createElement('div')
  face.className = 'pin__face'
  face.style.backgroundColor = first.color
  if (first.avatarUrl) {
    const photo = document.createElement('img')
    photo.alt = ''
    photo.src = first.avatarUrl
    face.append(photo)
  } else face.textContent = first.face
  const genre = document.createElement('div')
  genre.className = 'pin__genre'
  genre.textContent = GENRE_EMOJI[spot.genre]
  html.append(face, genre)
  if (hot) {
    const count = document.createElement('div')
    count.className = 'pin__count'
    count.textContent = String(spot.posts.length)
    html.append(count)
  }
  return L.divIcon({ html, className: 'pin-wrap', iconSize: [60, 66], iconAnchor: [30, 62] })
}

function PinMarker({ spot, active, onSelect }: { spot: Spot; active: boolean; onSelect: (s: Spot) => void }) {
  const friendOf = useFriend()
  const first = friendOf(spot.posts[0].friendId)
  const icon = useMemo(() => pinIcon(spot, active, first), [spot, active, first])
  return (
    <Marker
      position={[spot.lat, spot.lng]}
      title={spot.name}
      alt={spot.name}
      icon={icon}
      zIndexOffset={active ? 1000 : spot.posts.length * 10}
      eventHandlers={{ click: () => onSelect(spot) }}
    />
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

function MapEvents({ onTap, initial, onCenter, onLocation, results }: {
  initial: boolean
  onLocation: (point: L.LatLngTuple) => void
  onTap: () => void
  onCenter: (point: LatLng) => void
  results: PlaceResults | null
}) {
  const map = useMapEvents({
    click: onTap,
    moveend: ({ target }) => onCenter(target.getCenter().wrap()),
  })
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

export default function MapView({ spots, activeId, onSelect, onBackgroundTap, center, onCenter, results, selected, onPlace, onLocate }: Props) {
  const active = spots.find((s) => s.id === activeId) ?? null
  const map = useRef<L.Map>(null)
  const [location, setLocation] = useState<L.LatLngTuple | null>(null)
  return (
    <>
      <MapContainer ref={map} center={center ?? CAMPUS_CENTER} zoom={16} zoomControl={false} className="map">
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
          url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
        />
        <MapEvents onTap={onBackgroundTap} initial={!center} onCenter={onCenter} onLocation={setLocation} results={results} />
        <FlyToActive spot={selected ?? active} />
        {location && (
          <CircleMarker center={location} radius={8} pathOptions={{ color: '#fff', weight: 3, fillColor: '#2f5bff', fillOpacity: 1 }}>
            <Tooltip permanent direction="bottom">現在地</Tooltip>
          </CircleMarker>
        )}
        {spots.map((s) => (
          <PinMarker key={s.id} spot={s} active={s.id === activeId} onSelect={onSelect} />
        ))}
        {results?.places.map((place, i) => (
          <PlacePin key={i} place={place} number={i + 1} selected={place === selected} onPlace={onPlace} />
        ))}
      </MapContainer>
      {!active && !selected && <LocateButton onFound={(point) => {
        onLocate()
        setLocation(point)
        map.current?.setView(point, Math.max(map.current.getZoom(), 16), { animate: false })
      }} />}
    </>
  )
}
