import type { CategorySeries } from '@/lib/analytics-api'

/** The 6 banknote ink tokens drawn in Paper, in series order. */
export const seriesColors = [
  'var(--color-chart-1)',
  'var(--color-chart-2)',
  'var(--color-chart-3)',
  'var(--color-chart-4)',
  'var(--color-chart-5)',
  'var(--color-chart-6)',
] as const

export function colorOfSeries(series: CategorySeries, categoryIndex: number): string {
  if (series.kind === 'other') return 'var(--color-chart-muted)'
  if (series.kind === 'uncategorized') return 'var(--color-destructive)'
  return seriesColors[categoryIndex % seriesColors.length]
}

export function categoryColorMap(series: CategorySeries[]): Map<string, string> {
  const map = new Map<string, string>()
  let index = 0
  for (const item of series) {
    if (item.kind === 'category') {
      map.set(item.name, seriesColors[index % seriesColors.length])
      index += 1
    }
  }
  return map
}
