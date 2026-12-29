'use client'
import { useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { downloadPhoto } from '@/lib/image'

/** 公開URLを作らず、認証付きで取得した画像を表示中だけ保持する。 */
export function usePostPhoto(path: string, alt: string) {
  const [result, setResult] = useState<{ path: string; src?: string }>()

  useEffect(() => {
    let disposed = false
    let url: string | undefined
    const load = async () => {
      const { data, error } = await downloadPhoto(supabase, 'photos', path)
      if (disposed) return
      if (error || !data) return setResult({ path })
      url = URL.createObjectURL(data)
      setResult({ path, src: url })
    }
    load().catch(() => { if (!disposed) setResult({ path }) })
    return () => {
      disposed = true
      if (url) URL.revokeObjectURL(url)
    }
  }, [path])

  const current = result?.path === path ? result : null
  const image = current?.src
    ? <img src={current.src} alt={alt} draggable={false} onError={() => setResult({ path })} />
    : <small className="hint">{current ? '写真を表示できません' : '読み込み中…'}</small>
  return { image, ready: !!current?.src }
}

export default function PostPhoto({ path, alt }: { path: string; alt: string }) {
  return usePostPhoto(path, alt).image
}
