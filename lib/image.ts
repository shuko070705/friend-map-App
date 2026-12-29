import type { SupabaseClient } from '@supabase/supabase-js'

export const photoUploadOptions = { contentType: 'image/jpeg', cacheControl: '0', upsert: false }

type PhotoBucket = 'photos' | 'profile-photos'
type PhotoSize = 'full' | 'thumb'

async function requestPhoto(token: string, bucket: PhotoBucket, path: string, signal: AbortSignal, size: PhotoSize) {
  const response = await fetch('/api/photo', {
    method: 'POST', cache: 'no-store', redirect: 'error', credentials: 'omit', signal,
    priority: size === 'thumb' ? 'low' : 'high',
    headers: {
      Authorization: 'Bearer ' + token,
      'X-Photo-Bucket': bucket, 'X-Photo-Path': path,
      ...(size === 'thumb' ? { 'X-Photo-Size': 'thumb' } : {}),
    },
  })
  if (!response.ok || response.headers.get('content-type') !== 'image/jpeg') return { data: null, error: true }
  return { data: await response.blob(), error: false }
}

// 同じクライアント・認証情報の同じ画像だけ、進行中の通信を共有する。
// 終了した画像は保持せず、次の閲覧では再度サーバーで権限を確認する。
type PendingPhoto = {
  token: string
  controller: AbortController
  viewers: number
  request: ReturnType<typeof requestPhoto>
}
const pending = new WeakMap<SupabaseClient, Map<string, PendingPhoto>>()

export async function downloadPhoto(db: SupabaseClient, bucket: PhotoBucket, path: string, signal?: AbortSignal, size: PhotoSize = 'full') {
  if (signal?.aborted) return { data: null, error: true }
  const { data: { session } } = await db.auth.getSession()
  if (!session || signal?.aborted) return { data: null, error: true }
  const requests = pending.get(db) ?? new Map<string, PendingPhoto>()
  pending.set(db, requests)
  const key = size + '/' + bucket + '/' + path
  let photo = requests.get(key)
  // カード取得中にピンが画面に入ったら相乗りする。逆にカードへ縮小画像は渡さない。
  if (size === 'thumb' && !photo) photo = requests.get('full/' + bucket + '/' + path)
  if (!photo || photo.token !== session.access_token || photo.controller.signal.aborted) {
    const controller = new AbortController()
    const request = requestPhoto(session.access_token, bucket, path, controller.signal, size).finally(() => {
      if (requests.get(key)?.controller === controller) requests.delete(key)
    })
    photo = { token: session.access_token, controller, viewers: 0, request }
    requests.set(key, photo)
  }
  const current = photo
  current.viewers++
  const leave = () => {
    if (--current.viewers === 0) current.controller.abort()
  }
  signal?.addEventListener('abort', leave, { once: true })
  try {
    const result = await current.request
    return signal?.aborted ? { data: null, error: true } : result
  } finally {
    signal?.removeEventListener('abort', leave)
  }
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
