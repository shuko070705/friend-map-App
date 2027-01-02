import { supabase } from './supabase'
import type { FoodFilters, FoodTag } from './food'
import { photoUploadOptions, resizeImage } from './image'
import type { Genre, Post, Scene, Spot } from './types'

type SpotRow = Pick<Spot, 'id' | 'name' | 'lat' | 'lng' | 'genre' | 'scenes'> & {
  budget_max: number | null
  posts: {
    id: string
    author_id: string
    comment: string
    created_at: string
    tags: string[]
    cuisines: FoodFilters['cuisines']
    food_tags: FoodTag[]
    photo_path: string | null
    post_companions: { user_id: string }[]
  }[]
  wants: { user_id: string; status: string }[]
}

// 見えるスポットと投稿は RLS（自分・友達・同じグループ）で絞り込む
export async function fetchSpots(): Promise<Spot[]> {
  const { data, error } = await supabase.from('spots').select(`
    id,name,lat,lng,genre,scenes,budget_max,
    posts(id,author_id,comment,tags,cuisines,food_tags,photo_path,created_at,post_companions(user_id)),
    wants(user_id,status)
  `).returns<SpotRow[]>()
  if (error) throw error

  if (!Array.isArray(data)) throw new Error('投稿を確認できませんでした。')
  return data
    .map((s): Spot => {
      const posts = [...s.posts].sort((a, b) => a.created_at.localeCompare(b.created_at))
      return {
        id: s.id, name: s.name, lat: s.lat, lng: s.lng, genre: s.genre,
        scenes: s.scenes, budgetMax: s.budget_max ?? 0,
        tags: Array.from(new Set(posts.flatMap((p) => p.tags))),
        // RLS が返した投稿だけで、閲覧者ごとに絞り込み用の情報を作る。
        cuisines: [...new Set(posts.flatMap(p => p.cuisines ?? []))],
        foodTags: [...new Set(posts.flatMap(p => p.food_tags ?? []))],
        photoPath: [...posts].reverse().find((p) => p.photo_path)?.photo_path ?? undefined,
        posts: posts.map((p) => ({
          id: p.id, friendId: p.author_id, comment: p.comment, postedAt: p.created_at,
          tags: p.tags, photoPath: p.photo_path ?? undefined,
          cuisines: p.cuisines ?? [], foodTags: p.food_tags ?? [],
          companions: p.post_companions.map((c) => c.user_id),
        })),
        wantedBy: s.wants.filter((w) => w.status === 'want').map((w) => w.user_id),
      }
    })
    .filter((s) => s.posts.length > 0)
}

// DB の変更が成功した後に、不要になった自分の写真だけを Storage から削除する。
async function removePhoto(path: string, bucket: 'photos' | 'profile-photos' = 'photos') {
  try {
    const { data, error } = await supabase.storage.from(bucket).remove([path])
    return !error && !!data?.length
  } catch {
    return false
  }
}

export type Audience = { share_friends: boolean; group_ids: string[] }
type ShareGroup = { id: string; name: string; group_members: { user_id: string }[] }

// 共有先は投稿者が編集画面を開いたときにだけ取得する。
export async function readPostSettings(postId?: string) {
  const [groups, saved] = await Promise.all([
    supabase.from('groups').select('id,name,group_members(user_id)').order('name').returns<ShareGroup[]>(),
    postId ? supabase.from('post_audiences').select('share_friends,group_ids')
      .eq('post_id', postId).maybeSingle<Audience>() : null,
  ])
  if (groups.error) throw groups.error
  if (saved?.error) throw saved.error
  // 移行前に共有設定がなかった投稿を、編集だけで友達に公開しない。
  const audience = saved?.data ?? { share_friends: !postId, group_ids: [] }
  return { data: { groups: groups.data, audience }, error: null }
}

type PostInput = FoodFilters & {
  me: string
  audience: Audience
  post?: Post
  spotId?: string
  newSpot?: { name: string; lat: number; lng: number; genre: Genre; scene: Scene; budget: number }
  comment: string
  tags: string[]
  companions: string[]
  file: File | null
  clearPhoto: boolean
}

function photoFileId() {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  // スマホから開く開発用の HTTP でも使える乱数で、写真の保存名を作る。
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

export async function updateAvatar(me: string, previous: string | null, photo: Blob | null) {
  if (photo && (photo.type !== 'image/jpeg' || !photo.size || photo.size > 512 * 1024)) {
    throw new Error('プロフィール写真は512KB以下のJPEGを選んでください。')
  }
  const path = photo ? `${me}/${photoFileId()}.jpg` : null
  if (path && photo) {
    const { error } = await supabase.storage.from('profile-photos').upload(path, photo, photoUploadOptions)
    if (error) throw new Error('写真をアップロードできませんでした。')
  }
  try {
    const { error } = await supabase.from('profiles').update({ avatar_path: path }).eq('id', me).select('id').single()
    if (error) throw error
  } catch {
    if (path) await removePhoto(path, 'profile-photos')
    throw new Error('写真を変更できませんでした。ページを再読み込みしてご確認ください。')
  }
  return !previous || removePhoto(previous, 'profile-photos')
}

export async function savePost(input: PostInput) {
  const { me, post, file } = input
  if (post && post.friendId !== me) throw new Error('自分の投稿だけ編集できます。')
  let path = input.clearPhoto ? null : post?.photoPath ?? null
  if (file) {
    path = `${me}/${photoFileId()}.jpg`
    const blob = await resizeImage(file)
    if (blob === file || blob.type !== 'image/jpeg' || blob.size === 0 || blob.size > 5 * 1024 * 1024) {
      throw new Error('写真を変換できませんでした。別のJPEGかPNGの写真を選んでください。')
    }
    const { error } = await supabase.storage.from('photos').upload(path, blob, photoUploadOptions)
    if (error) throw new Error('写真をアップロードできませんでした。')
  }

  try {
    const { data, error } = await supabase.rpc('save_post_food', {
      p_cuisines: input.cuisines, p_food_tags: input.foodTags,
      p_post_id: post?.id ?? null, p_spot_id: input.spotId ?? null, p_new_spot: input.newSpot ?? null,
      p_comment: input.comment.trim(), p_tags: input.tags, p_photo_path: path, p_companions: input.companions,
      p_share_friends: input.audience.share_friends, p_group_ids: input.audience.group_ids,
    })
    if (error?.message === 'invalid audience' || error?.message === 'invalid companions') {
      throw new Error('グループや友達の情報が変わりました。投稿画面を開き直して共有先を確認してください。')
    }
    if (error?.message === 'invalid photo') throw new Error('写真を確認できません。写真を外すか、選び直してください。')
    if (error?.message === 'invalid content' || error?.message === 'invalid spot') {
      throw new Error('店名・予算・ひとこと・タグを確認してください。')
    }
    const spotId: unknown = data?.spot_id
    if (error || typeof spotId !== 'string') throw new Error('投稿を保存できませんでした。ページを再読み込みしてご確認ください。')
    const cleaned = post?.photoPath && post.photoPath !== path ? await removePhoto(post.photoPath) : true
    return { spotId, cleaned }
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
