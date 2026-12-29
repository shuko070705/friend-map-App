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
  Vary: 'Authorization, X-Photo-Bucket, X-Photo-Path, X-Photo-Size',
}
const fail = (status: number) => new Response(null, { status, headers })
const validPath = /^[a-f0-9-]{32,36}\/[a-f0-9-]{32,36}\.jpg$/

// Only authorized private JPEGs reach this step. Never store a second copy.
async function thumbnail(bytes: Uint8Array<ArrayBuffer>, bucket: Bucket) {
  // Cover the largest 3x displays (52px pin and 68px avatar).
  const side = bucket === 'photos' ? 160 : 208
  try {
    const { default: sharp } = await import('sharp')
    const result = await sharp(bytes, { limitInputPixels: 16_000_000 })
      .autoOrient()
      .resize(side, side, { fit: 'cover', withoutEnlargement: true })
      .jpeg({ quality: 78 })
      .timeout({ seconds: 2 })
      .toBuffer()
    if (result.length < bytes.length) return new Uint8Array(result)
  } catch {
    // A legacy JPEG that cannot be resized can still use the normal delivery path.
  }
  return bytes
}

export async function servePhoto(request: Request, base: string, publicKey: string, read: Reader) {
  const auth = request.headers.get('authorization')
  const bucket = request.headers.get('x-photo-bucket')
  const path = request.headers.get('x-photo-path')
  const variant = request.headers.get('x-photo-size')
  if (request.method !== 'POST') return fail(405)
  if (!auth || !/^Bearer [a-zA-Z0-9._-]{1,8192}$/.test(auth)) return fail(401)
  if ((bucket !== 'photos' && bucket !== 'profile-photos') || !path || !validPath.test(path)) return fail(404)
  if (variant !== null && variant !== 'thumb') return fail(400)
  if (!/^https:\/\/[a-z0-9]{20}\.supabase\.co$/.test(base) || !publicKey) return fail(503)
  try {
    const start = performance.now()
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
    const allowed = performance.now()
    const image = await read(bucket, path)
    const received = performance.now()
    const size = Number(image.headers.get('content-length'))
    const limit = bucket === 'photos' ? 5242880 : 524288
    if (image.status !== 200 || !image.body || image.headers.get('content-type')?.split(';')[0] !== 'image/jpeg'
        || size > limit || (image.headers.has('content-length') && size === 0)) {
      await image.body?.cancel()
      return fail(image.status === 404 ? 404 : 502)
    }
    // Durations only. Storage time ends at response headers, not the last byte.
    let timing = `auth;dur=${Math.round(allowed - start)}, storage;dur=${Math.round(received - allowed)}`
    let body: BodyInit = image.body
    if (variant === 'thumb') {
      const bytes = new Uint8Array(await image.arrayBuffer())
      if (bytes.length > limit || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) return fail(502)
      const loaded = performance.now()
      body = await thumbnail(bytes, bucket)
      timing += `, download;dur=${Math.round(loaded - received)}, resize;dur=${Math.round(performance.now() - loaded)}`
    }
    return new Response(body, { headers: { ...headers, 'Content-Type': 'image/jpeg', 'Server-Timing': timing } })
  } catch {
    return fail(503)
  }
}
