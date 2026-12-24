import type { SupabaseClient } from '@supabase/supabase-js'

export const photoUploadOptions = { contentType: 'image/jpeg', cacheControl: '0', upsert: false }

// 閲覧のたびに、現在のセッションと投稿・プロフィールの公開範囲をサーバーで確認する。
export async function downloadPhoto(db: SupabaseClient, bucket: 'photos' | 'profile-photos', path: string) {
  const { data: { session } } = await db.auth.getSession()
  if (!session) return { data: null, error: true }
  const response = await fetch('/api/photo', {
    method: 'POST', cache: 'no-store', redirect: 'error', credentials: 'omit',
    headers: {
      Authorization: 'Bearer ' + session.access_token,
      'X-Photo-Bucket': bucket, 'X-Photo-Path': path,
    },
  })
  if (!response.ok || response.headers.get('content-type') !== 'image/jpeg') return { data: null, error: true }
  return { data: await response.blob(), error: false }
}

/** 写真を長辺1280pxのJPEGに縮小（保存容量と通信量を節約） */
export async function resizeImage(file: File, max = 1280): Promise<Blob> {
  try {
    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' })
    const scale = Math.min(1, max / Math.max(bmp.width, bmp.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(bmp.width * scale)
    canvas.height = Math.round(bmp.height * scale)
    canvas.getContext('2d')!.drawImage(bmp, 0, 0, canvas.width, canvas.height)
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.82))
    return blob ?? file
  } catch {
    return file // 読み込めない形式（HEICなど）はそのまま
  }
}
