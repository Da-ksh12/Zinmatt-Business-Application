import { useEffect, useState } from 'react'
import { cn } from '@/lib/utils'
import { initials } from '@/lib/utils'

interface AvatarProps {
  name: string
  color?: string
  /** A real profile photo. Falls back to initials if absent or it fails to load. */
  src?: string | null
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl'
  className?: string
}

// Every colour keeps white initials readable (>= 4.5:1); the pick is stable per name.
const PALETTE = ['#C2410C', '#1D4ED8', '#15803D', '#B45309', '#6D28D9', '#BE185D', '#0E7490']

function colorFor(name: string) {
  let hash = 0
  for (let i = 0; i < name.length; i++) hash = (hash * 31 + name.charCodeAt(i)) >>> 0
  return PALETTE[hash % PALETTE.length]
}

const sizeClasses = {
  xs: 'size-6 text-[10px]',
  sm: 'size-8 text-xs',
  md: 'size-10 text-sm',
  lg: 'size-14 text-lg',
  xl: 'size-20 text-2xl',
}

export function Avatar({ name, color, src, size = 'md', className }: AvatarProps) {
  const [failed, setFailed] = useState(false)
  useEffect(() => setFailed(false), [src])
  const showPhoto = Boolean(src) && !failed

  return (
    <div
      className={cn(
        'relative flex shrink-0 items-center justify-center overflow-hidden rounded-full font-semibold text-white',
        showPhoto && 'bg-surface-muted',
        sizeClasses[size],
        className,
      )}
      style={showPhoto ? undefined : { backgroundColor: color ?? colorFor(name) }}
    >
      {showPhoto ? (
        <img src={src!} alt={name} draggable={false} onError={() => setFailed(true)} className="size-full object-cover" />
      ) : (
        initials(name)
      )}
    </div>
  )
}
