import markUrl from '@/assets/brand/zinmatt-mark.png'
import { cn } from '@/lib/utils'

export function Logo({ size = 28, className }: { size?: number; className?: string }) {
  return (
    <img
      src={markUrl}
      alt="Zinmatt"
      width={size}
      height={size}
      draggable={false}
      className={cn('shrink-0 select-none object-contain', className)}
      style={{ width: size, height: size }}
    />
  )
}
