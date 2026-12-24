'use client'
import { useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { downloadPhoto } from '@/lib/image'

/** 公開URLを作らず、認証付きで取得した画像を表示中だけ保持する。 */
export default function PostPhoto({ path, alt }: { path: string; alt: string }) {
  const [src, setSrc] = useState<string>()
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let disposed = false
    let url: string | undefined
    const load = async () => {
      const { data, error } = await downloadPhoto(supabase, 'photos', path)
      if (disposed) return
      if (error || !data) return setFailed(true)
      url = URL.createObjectURL(data)
      setSrc(url)
    }
    load().catch(() => { if (!disposed) setFailed(true) })
    return () => {
      disposed = true
      if (url) URL.revokeObjectURL(url)
    }
  }, [path])

  if (failed) return <small className="hint">写真を表示できません</small>
  return src ? <img src={src} alt={alt} onError={() => setFailed(true)} /> : <small className="hint">読み込み中…</small>
}
