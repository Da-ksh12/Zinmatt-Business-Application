import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'

const CELL_MIN_PX = 128
const GAP_PX = 12

/** Lays the filter controls out as one balanced grid. It takes the most
 * columns that fit the container at a readable minimum cell width, then
 * spreads the controls evenly over the rows that many columns need -- so
 * nine filters become one row of nine when there is room, or two rows of
 * five and four (never eight plus a lone orphan). Every cell in a row
 * starts and ends on the same grid lines. */
export function FilterGrid({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  const [columns, setColumns] = useState(2)

  // Runs after every render so a change in the number of filters (a custom
  // date range adds two, a role may hide the hierarchy controls) is picked up.
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const measure = () => {
      const count = el.children.length
      if (count === 0) return
      const width = el.clientWidth
      const fit = Math.max(1, Math.floor((width + GAP_PX) / (CELL_MIN_PX + GAP_PX)))
      const rows = Math.ceil(count / Math.min(fit, count))
      setColumns(Math.ceil(count / rows))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  })

  return (
    <div
      ref={ref}
      className="grid items-end gap-3 [&>*]:min-w-0"
      style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
    >
      {children}
    </div>
  )
}
