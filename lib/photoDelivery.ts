// Server-side handler. Only the caller's bearer token is used for authorization.
// The privileged reader runs only after a positive, live RLS decision.
type Bucket = 'photos' | 'profile-photos'
type Reader = (bucket: Bucket, path: string) => Promise<Response>

const headers = {
  'Cache-Control': 'private, no-store, max-age=0, must-revalidate',
  'CDN-Cache-Control': 'no-store',
  'Vercel-CDN-Cache-Control': 'no-store',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'X-Content-Type-Options': 'nosniff',
  Vary: 'Authorization, X-Photo-Bucket, X-Photo-Path',
}
const fail = (status: number) => new Response(null, { status, headers })
const validPath = /^[a-f0-9-]{32,36}\/[a-f0-9-]{32,36}\.jpg$/

export async function servePhoto(request: Request, base: string, publicKey: string, read: Reader) {
  const auth = request.headers.get('authorization')
  const bucket = request.headers.get('x-photo-bucket')
  const path = request.headers.get('x-photo-path')
  if (request.method !== 'POST') return fail(405)
  if (!auth || !/^Bearer [a-zA-Z0-9._-]{1,8192}$/.test(auth)) return fail(401)
  if ((bucket !== 'photos' && bucket !== 'profile-photos') || !path || !validPath.test(path)) return fail(404)
  if (!/^https:\/\/[a-z0-9]{20}\.supabase\.co$/.test(base) || !publicKey) return fail(503)
  try {
    const decision = await fetch(base + '/rest/v1/rpc/can_read_photo', {
      method: 'POST',
      headers: { apikey: publicKey, Authorization: auth, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_bucket: bucket, p_path: path }),
      cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(10000),
    })
    if (decision.status === 401) return fail(401)
    if (decision.status === 429) return fail(429)
    if (!decision.ok) return fail(decision.status === 403 ? 404 : 503)
    if (await decision.json() !== true) return fail(404)
    const image = await read(bucket, path)
    const size = Number(image.headers.get('content-length'))
    const limit = bucket === 'photos' ? 5242880 : 524288
    if (image.status !== 200 || !image.body || image.headers.get('content-type')?.split(';')[0] !== 'image/jpeg'
        || size > limit || (image.headers.has('content-length') && size === 0)) {
      await image.body?.cancel()
      return fail(image.status === 404 ? 404 : 502)
    }
    // Pass the stream, never upstream URLs, cookies, validators or error details.
    return new Response(image.body, { headers: { ...headers, 'Content-Type': 'image/jpeg' } })
  } catch {
    return fail(503)
  }
}
