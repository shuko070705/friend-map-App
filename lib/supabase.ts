import { createClient } from '@supabase/supabase-js'

// .env.local に設定した公開用の値（publishable / anon key）を使う
export const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.NEXT_PUBLIC_SUPABASE_KEY!,
)
