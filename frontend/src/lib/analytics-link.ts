import { addMonths } from '@/lib/statement-text'

export type PeriodPreset = '3M' | '6M' | '12M' | 'year' | 'all'

/**
 * URL contract for Análise (`/analise`):
 *   /analise?de=2027-01&ate=2027-06&categoria=Mercado&categoria=Alimentação&tag=viagem&sem-categoria=1
 *
 * Repeated query params support names containing commas or slashes without escaping.
 */
export type AnalyticsFilters = {
  from: string | null
  to: string | null
  merchants: string[]
  categories: string[]
  tags: string[]
  uncategorized: boolean
}

export const noAnalyticsFilters: AnalyticsFilters = {
  from: null,
  to: null,
  merchants: [],
  categories: [],
  tags: [],
  uncategorized: false,
}

function uniqueValues(values: string[]): string[] {
  const seen = new Set<string>()
  const result: string[] = []
  for (const raw of values) {
    if (!raw || seen.has(raw)) continue
    seen.add(raw)
    result.push(raw)
  }
  return result
}

export function readAnalyticsFilters(params: URLSearchParams): AnalyticsFilters {
  return {
    from: params.get('de') || null,
    to: params.get('ate') || null,
    merchants: uniqueValues(params.getAll('estabelecimento')),
    categories: uniqueValues(params.getAll('categoria')),
    tags: uniqueValues(params.getAll('tag')),
    uncategorized: params.get('sem-categoria') === '1',
  }
}

export function writeAnalyticsFilters(filters: AnalyticsFilters): URLSearchParams {
  const params = new URLSearchParams()
  if (filters.from) params.set('de', filters.from)
  if (filters.to) params.set('ate', filters.to)
  for (const merchant of uniqueValues(filters.merchants)) {
    params.append('estabelecimento', merchant)
  }
  for (const category of uniqueValues(filters.categories)) {
    params.append('categoria', category)
  }
  for (const tag of uniqueValues(filters.tags)) {
    params.append('tag', tag)
  }
  if (filters.uncategorized) params.set('sem-categoria', '1')
  return params
}

/** Whether any filter beyond the period range is active. */
export function isAnalyticsFiltered({
  merchants,
  categories,
  tags,
  uncategorized,
}: AnalyticsFilters): boolean {
  return merchants.length > 0 || categories.length > 0 || tags.length > 0 || uncategorized
}

export function toggleFilterValue(
  current: string[],
  value: string,
  isSame: (a: string, b: string) => boolean = (a, b) => a === b,
): string[] {
  return current.some((item) => isSame(item, value))
    ? current.filter((item) => !isSame(item, value))
    : [...current, value]
}

export type MonthRange = { from: string; to: string }

/** Statements arrive newest-first from `/api/statements`. */
export function presetRange(
  preset: PeriodPreset,
  statements: { month: string }[],
): MonthRange | null {
  if (statements.length === 0) return null
  const newest = statements[0].month
  const oldest = statements[statements.length - 1].month
  switch (preset) {
    case '3M':
      return { from: addMonths(newest, -2), to: newest }
    case '6M':
      return { from: addMonths(newest, -5), to: newest }
    case '12M':
      return { from: addMonths(newest, -11), to: newest }
    case 'year': {
      const year = newest.slice(0, 4)
      return { from: `${year}-01`, to: `${year}-12` }
    }
    case 'all':
      return { from: oldest, to: newest }
  }
}

/** Resolves the effective range when `de` or `ate` is omitted from the URL. */
export function resolveRange(
  filters: Pick<AnalyticsFilters, 'from' | 'to'>,
  statements: { month: string }[],
): MonthRange | null {
  if (statements.length === 0) return null
  const newest = statements[0].month
  const oldest = statements[statements.length - 1].month
  if (filters.from !== null || filters.to !== null) {
    return { from: filters.from ?? oldest, to: filters.to ?? newest }
  }
  const sixMonthsStart = addMonths(newest, -5)
  return {
    from: oldest > sixMonthsStart ? oldest : sixMonthsStart,
    to: newest,
  }
}

const presets: PeriodPreset[] = ['3M', '6M', '12M', 'year', 'all']

export function activePreset(
  from: string,
  to: string,
  statements: { month: string }[],
  preferred?: PeriodPreset | null,
): PeriodPreset | null {
  if (preferred) {
    const range = presetRange(preferred, statements)
    if (range && range.from === from && range.to === to) return preferred
  }
  for (const preset of presets) {
    const range = presetRange(preset, statements)
    if (range && range.from === from && range.to === to) return preset
  }
  return null
}
