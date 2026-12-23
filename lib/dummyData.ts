import type { Friend, Spot } from './types'

// 大学の位置に合わせて書き換えてください（ここでは東京・本郷付近）
export const CAMPUS_CENTER: [number, number] = [44.9760, -93.2350]
export const ME_ID = 'f0'

export const FRIENDS: Friend[] = [
  { id: 'f0', name: 'わたし', face: '😎', color: '#2F5BFF' },
  { id: 'f1', name: 'はると', face: '🐶', color: '#FF7A1A' },
  { id: 'f2', name: 'みお', face: '🐱', color: '#E4457B' },
  { id: 'f3', name: 'そうた', face: '🐻', color: '#1FA37A' },
  { id: 'f4', name: 'ゆい', face: '🐰', color: '#8A5CF6' },
]

export const friendById = (id: string) => FRIENDS.find((f) => f.id === id)!

export const SPOTS: Spot[] = [
  {
    id: 's1', name: '麺屋 こがらし', lat: 35.7135, lng: 139.7602, genre: 'ramen',
    scenes: ['lunch'], budgetMax: 900, tags: ['#神コスパ', '#リピ確定'],
    posts: [
      { id: 'p1', friendId: 'f1', comment: '大盛り無料。授業終わりに毎週行ってる', postedAt: '2026-11-02' },
      { id: 'p2', friendId: 'f3', comment: '煮干しが濃い。替え玉もあり', postedAt: '2026-11-20' },
      { id: 'p3', friendId: 'f2', comment: 'ハルトに連れてってもらった、うまい', postedAt: '2026-12-01' },
    ],
    wantedBy: ['f4'],
  },
  {
    id: 's2', name: '居酒屋 まるきち', lat: 35.7109, lng: 139.7641, genre: 'izakaya',
    scenes: ['drink'], budgetMax: 3000, tags: ['#2次会向き', '#リピ確定'],
    posts: [{ id: 'p4', friendId: 'f3', comment: '個室あり。8人で入れた', postedAt: '2026-10-18' }],
    wantedBy: ['f0', 'f2'],
  },
  {
    id: 's3', name: 'Cafe nokori', lat: 35.7144, lng: 139.7634, genre: 'cafe',
    scenes: ['cafe'], budgetMax: 800, tags: ['#デート向きかも', '#勉強できる'],
    posts: [{ id: 'p5', friendId: 'f2', comment: 'コンセントあり、長居しやすい', postedAt: '2026-11-11' }],
    wantedBy: [],
  },
  {
    id: 's4', name: '丼丸 本郷店', lat: 35.7118, lng: 139.7588, genre: 'don',
    scenes: ['lunch'], budgetMax: 700, tags: ['#神コスパ'],
    posts: [{ id: 'p6', friendId: 'f4', comment: '700円でごはん大盛り。安い', postedAt: '2026-11-25' }],
    wantedBy: ['f1'],
  },
  {
    id: 's5', name: 'ことり堂', lat: 35.7101, lng: 139.7614, genre: 'sweets',
    scenes: ['cafe'], budgetMax: 1200, tags: ['#デート向き'],
    posts: [
      { id: 'p7', friendId: 'f4', comment: 'パフェが映える', postedAt: '2026-12-05' },
      { id: 'p8', friendId: 'f2', comment: '今度みんなで行こ', postedAt: '2026-12-09' },
    ],
    wantedBy: ['f0', 'f3'],
  },
]
