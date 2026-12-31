import {
  noFilters,
  readFilters,
  writeFilters,
  type StatementFilters,
} from '@/lib/statement-link'

/**
 * What the address of Análise says, with the names and the meaning of the Extrato's:
 *
 *   /?mes=2027-03&estabelecimento=Padaria+Aurora&categoria=Mercado&tag=viagem
 */
export type AnalysisFilters = Pick<StatementFilters, 'month' | 'merchant' | 'category' | 'tag'>

export function readAnalysisFilters(params: URLSearchParams): AnalysisFilters {
  const { month, merchant, category, tag } = readFilters(params)
  return { month, merchant, category, tag }
}

export function writeAnalysisFilters(filters: AnalysisFilters): URLSearchParams {
  return writeFilters({ ...noFilters, ...filters })
}

/** Whether it shows less than the whole statement. */
export function isAnalysisFiltered({ merchant, category, tag }: AnalysisFilters): boolean {
  return merchant !== null || category !== null || tag !== null
}
