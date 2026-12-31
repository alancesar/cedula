import type { UnknownFilter } from '@/lib/transactions-api'

/** When the address filters by something that is not there. */
export const unknownFilterText: Record<UnknownFilter, string> = {
  merchant: 'Este estabelecimento não está nas faturas importadas',
  category: 'Esta categoria não existe mais',
  tag: 'Esta tag não existe mais',
}
