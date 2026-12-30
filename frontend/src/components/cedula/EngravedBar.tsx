const stripe = 2.5

const colors = {
  default: 'var(--color-chart-1)',
  muted: 'var(--color-chart-muted)',
  destructive: 'var(--color-destructive)',
}

type EngravedBarProps = {
  cents: number
  /** The largest absolute amount in the chart: it gets the whole length. */
  maxCents: number
  /** Length of the longest bar, in px. */
  length: number
  thickness: number
  /** A row grows to the right; a column, upwards. */
  direction: 'row' | 'column'
  tone?: keyof typeof colors
}

/**
 * A bar as long as the amount's absolute value. Zero draws nothing, and any
 * other amount at least one stripe. It is decorative: write the amount, with
 * its sign, beside it.
 */
export function EngravedBar({
  cents,
  maxCents,
  length,
  thickness,
  direction,
  tone = 'default',
}: EngravedBarProps) {
  if (cents === 0) return null

  const share = maxCents > 0 ? Math.min(1, Math.abs(cents) / maxCents) : 1
  const size = Math.max(stripe, Math.round(share * length))
  const middle = thickness / 2
  const isRow = direction === 'row'
  const [width, height] = isRow ? [size, thickness] : [thickness, size]

  return (
    <svg
      aria-hidden="true"
      focusable="false"
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      className="shrink-0"
    >
      <line
        {...(isRow
          ? { x1: 0, y1: middle, x2: size, y2: middle }
          : { x1: middle, y1: size, x2: middle, y2: 0 })}
        stroke={colors[tone]}
        strokeWidth={thickness}
        strokeDasharray={`${stripe} 1.5`}
      />
    </svg>
  )
}
