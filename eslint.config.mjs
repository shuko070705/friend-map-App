import { defineConfig, globalIgnores } from 'eslint/config'
import next from '@next/eslint-plugin-next'
import reactHooks from 'eslint-plugin-react-hooks'
import tseslint from 'typescript-eslint'

export default defineConfig([
  globalIgnores(['.next/**', '.vercel/**', 'next-env.d.ts']),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      tseslint.configs.recommended,
      next.configs['core-web-vitals'],
      reactHooks.configs.flat.recommended,
    ],
  },
  // 既存の画像・アカウントの読み込みと地図の ref に限り、移行時の指摘を警告として残す。
  {
    files: ['components/{AuthGate,PostForm,ProfilePhotoSettings}.tsx', 'lib/profiles.tsx'],
    rules: { 'react-hooks/set-state-in-effect': 'warn' },
  },
  {
    files: ['components/MapView.tsx'],
    rules: { 'react-hooks/immutability': 'warn' },
  },
])
