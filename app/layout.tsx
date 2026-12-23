import type { Metadata, Viewport } from 'next'
import { Zen_Maru_Gothic } from 'next/font/google'
import './globals.css'

const font = Zen_Maru_Gothic({ weight: ['400', '500', '700'], preload: false, display: 'swap' })

export const metadata: Metadata = { title: 'ともマップ', description: '友達のおすすめだけが見える地図' }
export const viewport: Viewport = { width: 'device-width', initialScale: 1, viewportFit: 'cover' }

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ja">
      <body className={font.className}>{children}</body>
    </html>
  )
}
