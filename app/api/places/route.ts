import { servePlaces } from '@/lib/placeSearchServer'

export const runtime = 'nodejs'

export function POST(request: Request) {
  return servePlaces(request, {
    base: process.env.NEXT_PUBLIC_SUPABASE_URL ?? '',
    publicKey: process.env.NEXT_PUBLIC_SUPABASE_KEY ?? '',
    geoKey: process.env.GEOAPIFY_API_KEY ?? '',
  })
}
