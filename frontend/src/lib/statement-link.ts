/**
 * What the Extrato address says. The names are a contract: Upload and Análise
 * link to them, and so do saved links.
 *
 *   /extrato?mes=2027-03&busca=padaria&categoria=Mercado&tag=viagem&sem-categoria=1
 *
 * A parameter that is absent or empty filters nothing. Without a month, it is the
 * newest statement.
 */
export type StatementFilters = {
  /** As written in the address: it may not be a month at all. */
  month: string | null
  search: string | null
  category: string | null
  tag: string | null
  uncategorized: boolean
}

const noFilters: StatementFilters = {
  month: null,
  search: null,
  category: null,
  tag: null,
  uncategorized: false,
}

/** A blank search is no search. Half an emoji would come back changed. */
export function cleanSearch(text: string): string | null {
  return text.replace(/\p{Surrogate}/gu, '\uFFFD').trim() || null
}

export function readFilters(params: URLSearchParams): StatementFilters {
  return {
    month: params.get('mes') || null,
    search: cleanSearch(params.get('busca') ?? ''),
    category: params.get('categoria') || null,
    tag: params.get('tag') || null,
    uncategorized: params.get('sem-categoria') === '1',
  }
}

export function writeFilters(filters: StatementFilters): URLSearchParams {
  const params = new URLSearchParams()
  if (filters.month) params.set('mes', filters.month)
  if (filters.search) params.set('busca', filters.search)
  if (filters.category) params.set('categoria', filters.category)
  if (filters.tag) params.set('tag', filters.tag)
  if (filters.uncategorized) params.set('sem-categoria', '1')
  return params
}

/** Whether it shows less than the whole statement. */
export function isFiltered({ search, category, tag, uncategorized }: StatementFilters): boolean {
  return search !== null || category !== null || tag !== null || uncategorized
}

export function statementPath(filters: Partial<StatementFilters>): string {
  const query = writeFilters({ ...noFilters, ...filters }).toString()
  return query ? `/extrato?${query}` : '/extrato'
}
