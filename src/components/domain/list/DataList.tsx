import type { ReactNode } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Skeleton } from '@/components/ui/Skeleton'
import { EmptyState } from '@/components/ui/EmptyState'
import { cn } from '@/lib/utils'
import type { LucideIcon } from 'lucide-react'

export interface ListColumn<T> {
  key: string
  header: ReactNode
  cell: (row: T) => ReactNode
  align?: 'left' | 'right'
  /** Column is hidden below this breakpoint; the card view shows the same data. */
  hideBelow?: 'md' | 'lg' | 'xl'
  className?: string
}

/** Desktop: a real table with a sticky header. Mobile: the same rows as
 * stacked cards (`renderCard`) -- never a horizontally crushed table. */
export function DataList<T>({
  columns,
  rows,
  rowKey,
  onRowClick,
  renderCard,
  loading,
  emptyIcon,
  emptyTitle,
  emptyDescription,
}: {
  columns: ListColumn<T>[]
  rows: T[]
  rowKey: (row: T) => string
  onRowClick?: (row: T) => void
  renderCard: (row: T) => ReactNode
  loading?: boolean
  emptyIcon: LucideIcon
  emptyTitle: string
  emptyDescription?: string
}) {
  if (loading && rows.length === 0) {
    return (
      <div className="space-y-3 py-2">
        {Array.from({ length: 5 }).map((_, i) => (
          <Skeleton key={i} className="h-14 w-full" />
        ))}
      </div>
    )
  }
  if (rows.length === 0) {
    return <EmptyState icon={emptyIcon} title={emptyTitle} description={emptyDescription} />
  }

  return (
    <>
      <div className="hidden md:block">
        <div className="overflow-x-auto rounded-2xl border border-border">
          <table className="w-full min-w-[640px] border-collapse text-sm">
            <thead className="sticky top-0 z-10 bg-surface">
              <tr className="border-b border-border text-left text-xs font-medium text-fg-muted">
                {columns.map((c) => (
                  <th
                    key={c.key}
                    className={cn(
                      'whitespace-nowrap px-3.5 py-2.5',
                      c.align === 'right' && 'text-right',
                      c.hideBelow === 'md' && 'hidden md:table-cell',
                      c.hideBelow === 'lg' && 'hidden lg:table-cell',
                      c.hideBelow === 'xl' && 'hidden xl:table-cell',
                      c.className,
                    )}
                  >
                    {c.header}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className={cn(loading && 'opacity-60')}>
              {rows.map((row) => (
                <tr
                  key={rowKey(row)}
                  onClick={onRowClick ? () => onRowClick(row) : undefined}
                  className={cn('border-b border-border last:border-0', onRowClick && 'cursor-pointer hover:bg-surface-muted')}
                >
                  {columns.map((c) => (
                    <td
                      key={c.key}
                      className={cn(
                        'px-3.5 py-3 align-middle text-fg',
                        c.align === 'right' && 'text-right',
                        c.hideBelow === 'md' && 'hidden md:table-cell',
                        c.hideBelow === 'lg' && 'hidden lg:table-cell',
                        c.hideBelow === 'xl' && 'hidden xl:table-cell',
                        c.className,
                      )}
                    >
                      {c.cell(row)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className={cn('space-y-3 md:hidden', loading && 'opacity-60')}>
        {rows.map((row) => (
          <div
            key={rowKey(row)}
            onClick={onRowClick ? () => onRowClick(row) : undefined}
            className={cn('rounded-2xl border border-border bg-surface p-3.5', onRowClick && 'cursor-pointer active:bg-surface-muted')}
          >
            {renderCard(row)}
          </div>
        ))}
      </div>
    </>
  )
}

export function ListPagination({
  page,
  pageSize,
  total,
  onPageChange,
}: {
  page: number
  pageSize: number
  total: number
  onPageChange: (page: number) => void
}) {
  if (total <= pageSize) {
    return total > 0 ? <p className="pt-3 text-center text-xs text-fg-subtle">{total} record{total === 1 ? '' : 's'}</p> : null
  }
  const from = page * pageSize + 1
  const to = Math.min((page + 1) * pageSize, total)
  const lastPage = Math.ceil(total / pageSize) - 1
  return (
    <div className="flex items-center justify-between gap-3 pt-3">
      <p className="text-xs text-fg-subtle">
        {from}–{to} of {total}
      </p>
      <div className="flex items-center gap-2">
        <Button variant="secondary" size="sm" disabled={page === 0} onClick={() => onPageChange(page - 1)} aria-label="Previous page">
          <ChevronLeft className="size-4" />
        </Button>
        <span className="text-xs text-fg-muted">
          {page + 1} / {lastPage + 1}
        </span>
        <Button variant="secondary" size="sm" disabled={page >= lastPage} onClick={() => onPageChange(page + 1)} aria-label="Next page">
          <ChevronRight className="size-4" />
        </Button>
      </div>
    </div>
  )
}
