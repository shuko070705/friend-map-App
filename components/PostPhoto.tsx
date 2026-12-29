'use client'
import { useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { downloadPhoto } from '@/lib/image'

/** 公開URLを作らず、認証付きで取得した画像を表示中だけ保持する。 */
export function usePostPhoto(path: string, alt: string) {
  const [result, setResult] = useState<{ path: string; src?: string }>()
  // A→B→A と素早く戻ったとき、B の取得中に破棄した A の URL を再表示しない。
  if (result && result.path !== path) setResult(undefined)

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    let url: string | undefined
    const load = async () => {
      const { data, error } = await downloadPhoto(supabase, 'photos', path, signal)
      if (signal.aborted) return
      if (error || !data) return setResult({ path })
      url = URL.createObjectURL(data)
      setResult({ path, src: url })
    }
    load().catch(() => { if (!signal.aborted) setResult({ path }) })
    return () => {
      controller.abort()
      if (url) URL.revokeObjectURL(url)
    }
  }, [path])

  const current = result?.path === path ? result : null
  const image = current?.src
    ? <img src={current.src} alt={alt} draggable={false}
        onError={() => setResult(prev => prev === current ? { path } : prev)} />
    : <small className="hint">{current ? '写真を表示できません' : '読み込み中…'}</small>
  return { image, ready: !!current?.src }
}

export default function PostPhoto({ path, alt }: { path: string; alt: string }) {
  return usePostPhoto(path, alt).image
}
