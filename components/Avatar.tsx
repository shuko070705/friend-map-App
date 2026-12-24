import type { Friend } from '@/lib/types'

export default function Avatar({ friend, label }: { friend?: Friend; label?: string }) {
  return (
    <span className="avatar" style={{ backgroundColor: friend?.color }}
      role={label ? 'img' : undefined} aria-label={label} aria-hidden={!label}>
      {friend?.avatarUrl ? <img src={friend.avatarUrl} alt="" /> : friend?.face ?? '🙂'}
    </span>
  )
}
