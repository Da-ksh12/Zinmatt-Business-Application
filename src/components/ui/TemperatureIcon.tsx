import { temperatureMeta } from '@/lib/status'
import { cn } from '@/lib/utils'
import type { LeadTemperature } from '@/data/types'

const toneColor: Record<string, string> = {
  danger: 'text-danger',
  warning: 'text-warning-strong',
  info: 'text-info',
}

export function TemperatureIcon({ value, className }: { value: LeadTemperature; className?: string }) {
  const meta = temperatureMeta[value]
  return <meta.icon aria-label={meta.label} className={cn('size-[15px] shrink-0', toneColor[meta.tone], className)} />
}
