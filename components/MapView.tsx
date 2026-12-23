'use client'
import { useEffect, useMemo, useRef, useState } from 'react'
import { CircleMarker, MapContainer, Marker, TileLayer, Tooltip, useMap, useMapEvents } from 'react-leaflet'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { CAMPUS_CENTER } from '@/lib/dummyData'
import { useFriend } from '@/lib/profiles'
import { GENRE_EMOJI, type Friend, type Spot } from '@/lib/types'

const SHEET_OFFSET_PX = 140 // ボトムシートで隠れる分だけピンを上にずらす

function pinIcon(spot: Spot, active: boolean, first: Friend) {
  const hot = spot.posts.length >= 2 // 複数人のおすすめは大きく目立たせる
  const html = `
    <div class="pin ${hot ? 'pin--hot' : ''} ${active ? 'pin--active' : ''}" style="--c:${first.color}">
      <div class="pin__face">${first.face}</div>
      <div class="pin__genre">${GENRE_EMOJI[spot.genre]}</div>
      ${hot ? `<div class="pin__count">${spot.posts.length}</div>` : ''}
    </div>`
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
function FlyToActive({ spot }: { spot: Spot | null }) {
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

function TapBackground({ onTap }: { onTap: () => void }) {
  useMapEvents({ click: onTap })
  return null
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
  activeId: string | null
  onSelect: (s: Spot) => void
  onBackgroundTap: () => void
}

export default function MapView({ spots, activeId, onSelect, onBackgroundTap }: Props) {
  const active = spots.find((s) => s.id === activeId) ?? null
  const map = useRef<L.Map>(null)
  const [location, setLocation] = useState<L.LatLngTuple | null>(null)
  return (
    <>
      <MapContainer ref={map} center={CAMPUS_CENTER} zoom={16} zoomControl={false} className="map">
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
          url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
        />
        <TapBackground onTap={onBackgroundTap} />
        <FlyToActive spot={active} />
        {location && (
          <CircleMarker center={location} radius={8} pathOptions={{ color: '#fff', weight: 3, fillColor: '#2f5bff', fillOpacity: 1 }}>
            <Tooltip permanent direction="bottom">現在地</Tooltip>
          </CircleMarker>
        )}
        {spots.map((s) => (
          <PinMarker key={s.id} spot={s} active={s.id === activeId} onSelect={onSelect} />
        ))}
      </MapContainer>
      {!active && <LocateButton onFound={(point) => {
        setLocation(point)
        map.current?.setView(point, Math.max(map.current.getZoom(), 16), { animate: false })
      }} />}
    </>
  )
}
