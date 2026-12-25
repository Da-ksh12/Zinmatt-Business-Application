import { Link } from 'react-router-dom'
import { motion } from 'framer-motion'
import type { LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'

export interface WorkTile {
  icon: LucideIcon
  count: number
  label: string
  to: string
  tone: 'primary' | 'danger' | 'warning' | 'info'
}

const toneText: Record<WorkTile['tone'], string> = {
  primary: 'text-primary',
  danger: 'text-danger-strong',
  warning: 'text-warning-strong',
  info: 'text-info-strong',
}

export function TodayWorkTiles({ tiles }: { tiles: WorkTile[] }) {
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {tiles.map((tile, i) => (
        <motion.div
          key={tile.label}
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: i * 0.05, duration: 0.3 }}
        >
          <Link
            to={tile.to}
            className="group flex flex-col gap-2.5 rounded-xl border border-border bg-surface p-4 transition-all duration-150 hover:-translate-y-0.5 hover:border-border-strong hover:shadow-md"
          >
            <div className="flex items-center gap-1.5 text-fg-muted">
              <tile.icon className={cn('size-3.5 shrink-0', toneText[tile.tone])} strokeWidth={1.75} />
              <p className="truncate text-[13px] font-medium">{tile.label}</p>
            </div>
            <p className="text-2xl font-semibold tracking-tight text-fg">{tile.count}</p>
          </Link>
        </motion.div>
      ))}
    </div>
  )
}
