import { useEffect, useRef, useState } from 'react'
import type { Friend } from '@/lib/types'

export default function Avatar({ friend, label }: { friend?: Friend; label?: string }) {
  const target = useRef<HTMLSpanElement>(null)
  const [photo, setPhoto] = useState<{ friend: Friend; url: string }>()
  useEffect(() => {
    const load = friend?.loadAvatar
    if (!target.current || !friend || !load) return
    let disposed = false
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting || disposed) return
      observer.disconnect()
      void load().then(url => {
        if (url && !disposed) setPhoto({ friend, url })
      })
    })
    observer.observe(target.current)
    return () => { disposed = true; observer.disconnect() }
  }, [friend])
  return (
    <span ref={target} className="avatar" style={{ backgroundColor: friend?.color }}
      role={label ? 'img' : undefined} aria-label={label} aria-hidden={!label}>
      {photo && photo.friend === friend ? <img src={photo.url} alt="" /> : friend?.face ?? '🙂'}
    </span>
  )
}
