import { searchTerm } from './placeQuery'

// 英語名を保存値として共有。別名は検索と明示された cuisine の正規化にだけ使う。
export const CUISINES = ['Japanese', 'Chinese', 'Korean', 'Mexican', 'American', 'Italian',
  'Thai', 'Indian', 'Vietnamese', 'Mediterranean', 'French', 'Other'] as const
export const FOOD_TAGS = ['Healthy', 'Vegetarian', 'Vegan', 'Gluten-Free', 'Halal'] as const
export type Cuisine = typeof CUISINES[number]
export type FoodTag = typeof FOOD_TAGS[number]
export type FoodFilters = { cuisines: Cuisine[]; foodTags: FoodTag[] }
export const NO_FOOD_FILTERS: FoodFilters = { cuisines: [], foodTags: [] }

export const foodAliases: Record<Cuisine | FoodTag, string> = {
  Japanese: '和食 日本料理 日本食 和風', Chinese: '中華 中華料理 中国料理',
  Korean: '韓国料理 韓国 コリアン', Mexican: 'メキシコ料理 メキシカン',
  American: 'アメリカ料理 アメリカン', Italian: 'イタリア料理 イタリアン',
  Thai: 'タイ料理', Indian: 'インド料理', Vietnamese: 'ベトナム料理',
  Mediterranean: '地中海料理', French: 'フランス料理 フレンチ', Other: 'その他',
  Healthy: 'ヘルシー 健康的', Vegetarian: 'ベジタリアン 菜食', Vegan: 'ヴィーガン ビーガン',
  'Gluten-Free': 'グルテンフリー gluten free glutenfree', Halal: 'ハラル ハラール',
}

export function cuisineForTerm(text: string) {
  const key = searchTerm(text)
  return CUISINES.find(c => c.toLowerCase() === key || foodAliases[c].split(' ').includes(key))
}

// 店名・住所・料理名からの推測や、未知の分類を Other に置き換える処理はしない。
export function providerCuisines(types: string[], cuisine: unknown): Cuisine[] {
  const labels = types.filter(t => t.startsWith('catering.restaurant.'))
    .map(t => t.slice('catering.restaurant.'.length))
  for (const value of Array.isArray(cuisine) ? cuisine : [cuisine]) {
    if (typeof value === 'string') labels.push(...value.split(/[;,]/))
  }
  const matches = labels.map(cuisineForTerm)
  return CUISINES.filter(c => matches.includes(c))
}

export function matchesFood(item: Partial<FoodFilters>, filters: FoodFilters) {
  return (!filters.cuisines.length || filters.cuisines.some(c => item.cuisines?.includes(c))) &&
    (!filters.foodTags.length || filters.foodTags.some(t => item.foodTags?.includes(t)))
}
