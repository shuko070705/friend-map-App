import { supabase } from './supabase'
import { resizeImage } from './image'
import type { Genre, Post, Scene, Spot } from './types'

type SpotRow = Pick<Spot, 'id' | 'name' | 'lat' | 'lng' | 'genre' | 'scenes'> & {
  budget_max: number | null
  posts: {
    id: string
    author_id: string
    comment: string
    created_at: string
    tags: string[]
    photo_path: string | null
    post_companions: { user_id: string }[]
  }[]
  wants: { user_id: string; status: string }[]
}

// 見えるスポットと投稿は RLS（自分・友達・同じグループ）で絞り込む
export async function fetchSpots(): Promise<Spot[]> {
  const { data, error } = await supabase.from('spots').select(`
    id,name,lat,lng,genre,scenes,budget_max,
    posts(id,author_id,comment,tags,photo_path,created_at,post_companions(user_id)),
    wants(user_id,status)
  `).returns<SpotRow[]>()
  if (error) throw error

  return (data ?? [])
    .map((s): Spot => {
      const posts = [...s.posts].sort((a, b) => a.created_at.localeCompare(b.created_at))
      return {
        id: s.id, name: s.name, lat: s.lat, lng: s.lng, genre: s.genre,
        scenes: s.scenes, budgetMax: s.budget_max ?? 0,
        tags: Array.from(new Set(posts.flatMap((p) => p.tags))),
        photoPath: [...posts].reverse().find((p) => p.photo_path)?.photo_path ?? undefined,
        posts: posts.map((p) => ({
          id: p.id, friendId: p.author_id, comment: p.comment, postedAt: p.created_at,
          tags: p.tags, photoPath: p.photo_path ?? undefined,
          companions: p.post_companions.map((c) => c.user_id),
        })),
        wantedBy: s.wants.filter((w) => w.status === 'want').map((w) => w.user_id),
      }
    })
    .filter((s) => s.posts.length > 0)
}

// DB の変更が成功した後に、不要になった自分の写真だけを Storage から削除する。
async function removePhoto(path: string) {
  try {
    const { data, error } = await supabase.storage.from('photos').remove([path])
    return !error && !!data?.length
  } catch {
    return false
  }
}

type PostInput = {
  me: string
  post?: Post
  spotId?: string
  newSpot?: { name: string; lat: number; lng: number; genre: Genre; scene: Scene; budget: number }
  comment: string
  tags: string[]
  companions: string[]
  file: File | null
  clearPhoto: boolean
}

export async function savePost(input: PostInput) {
  const { me, post, file } = input
  if (post && post.friendId !== me) throw new Error('自分の投稿だけ編集できます。')
  let path = input.clearPhoto ? null : post?.photoPath ?? null
  if (file) {
    path = `${me}/${crypto.randomUUID()}.jpg`
    const blob = await resizeImage(file)
    const { error } = await supabase.storage.from('photos').upload(path, blob, { contentType: 'image/jpeg' })
    if (error) throw new Error('写真をアップロードできませんでした。')
  }

  try {
    const { data, error } = await supabase.rpc('save_post', {
      p_post_id: post?.id ?? null, p_spot_id: input.spotId ?? null, p_new_spot: input.newSpot ?? null,
      p_comment: input.comment.trim(), p_tags: input.tags, p_photo_path: path, p_companions: input.companions,
    })
    if (error || typeof data !== 'string') throw new Error('投稿を保存できませんでした。ページを再読み込みしてご確認ください。')
    const cleaned = post?.photoPath && post.photoPath !== path ? await removePhoto(post.photoPath) : true
    return { spotId: data, cleaned }
  } catch (error) {
    // 保存できなかった場合も、使用中の写真は Storage の削除ポリシーで保護される
    if (file && path) await removePhoto(path)
    throw error
  }
}

export async function deletePost(post: Post, me: string) {
  if (post.friendId !== me) throw new Error('自分の投稿だけ削除できます。')
  const { data, error } = await supabase.from('posts').delete()
    .eq('id', post.id).eq('author_id', me).select('photo_path').single()
  if (error || !data) throw new Error('投稿を削除できませんでした。ページを再読み込みしてご確認ください。')
  return data.photo_path ? removePhoto(data.photo_path) : true
}

export async function setWant(spotId: string, userId: string, on: boolean) {
  const { error } = on
    ? await supabase.from('wants').upsert({ spot_id: spotId, user_id: userId, status: 'want' })
    : await supabase.from('wants').delete().eq('spot_id', spotId).eq('user_id', userId)
  if (error) throw error
}
