import { servePhoto } from '@/lib/photoDelivery'

export async function POST(request: Request) {
  const base = (process.env.NEXT_PUBLIC_SUPABASE_URL ?? '').replace(/\/$/, '')
  const publicKey = process.env.NEXT_PUBLIC_SUPABASE_KEY ?? ''
  return servePhoto(request, base, publicKey, async (bucket, path) => {
    const secret = process.env.SUPABASE_PHOTO_SECRET_KEY
    if (!secret?.startsWith('sb_secret_')) throw new Error('Photo delivery is not configured')
    // A server-only key, never the caller's session, downloads an already authorized object.
    return fetch(base + '/storage/v1/object/authenticated/' + bucket + '/' + path, {
      headers: { apikey: secret }, cache: 'no-store', redirect: 'error',
      signal: AbortSignal.timeout(25000),
    })
  })
}
