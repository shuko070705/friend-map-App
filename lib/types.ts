export type Scene = 'lunch' | 'drink' | 'cafe'
export type Genre = 'ramen' | 'izakaya' | 'cafe' | 'don' | 'sweets'

export type Friend = {
  id: string; name: string; face: string; color: string; friend_code?: string
  avatar_path?: string | null
  avatarUrl?: string
}

export type Post = {
  id: string
  friendId: string
  comment: string
  postedAt: string
  companions?: string[]
  tags?: string[]
  photoPath?: string
}

export type Spot = {
  id: string
  name: string
  lat: number
  lng: number
  genre: Genre
  scenes: Scene[]
  budgetMax: number // USD
  tags: string[]
  photoPath?: string
  posts: Post[] // 先頭が「開拓者」（最初にピンを立てた人）
  wantedBy: string[]
}

export type FilterKey = 'all' | 'wanted' | Scene | 'cheap'

export const GENRE_EMOJI: Record<Genre, string> = {
  ramen: '🍜', izakaya: '🍻', cafe: '☕', don: '🍚', sweets: '🍰',
}
