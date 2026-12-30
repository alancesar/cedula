import { monthName, transactionsText } from '@/lib/statement-text'
import { lineName, type Edit } from '@/lib/transaction-edits'
import type { Group } from '@/lib/transactions-api'

/** "a", "a e b", "a, b e c" */
export function listText(items: string[]): string {
  if (items.length < 2) return items.join('')
  return `${items.slice(0, -1).join(', ')} e ${items.at(-1)}`
}

/** "Quitanda do Porto", or "3 lançamentos" */
export function whoText(groups: Group[]): string {
  return groups.length === 1 ? lineName(groups[0]) : transactionsText(groups.length)
}

export function merchantsOf(groups: Group[]): string[] {
  return [...new Set(groups.flatMap(({ merchant }) => merchant ?? []))]
}

/** What was saved, in the past, for the message on screen. */
export function savedText(edit: Edit): string {
  const who = whoText(edit.groups)
  if (edit.kind === 'tags') {
    const quoted = (names: string[]) => listText(names.map((name) => `“${name}”`))
    return [
      edit.add.length > 0 && `${who}: tag ${quoted(edit.add)} adicionada.`,
      edit.remove.length > 0 && `${who}: tag ${quoted(edit.remove)} removida.`,
    ]
      .filter(Boolean)
      .join(' ')
  }
  if (edit.category !== null) return `${who}: ${edit.category}.`
  const merchants = merchantsOf(edit.groups)
  const memory =
    merchants.length === 0
      ? ''
      : merchants.length === 1
        ? ` O aplicativo não lembra mais uma categoria para ${merchants[0]}.`
        : ' O aplicativo não lembra mais uma categoria para estes estabelecimentos.'
  return `${who}: categoria removida.${memory}`
}

export function remainingText(count: number): string {
  if (count === 0) return 'Tudo categorizado nesta fatura.'
  return `${count === 1 ? 'Falta 1' : `Faltam ${count}`} sem categoria em toda a fatura.`
}

function countBy(groups: Group[], key: (group: Group) => string): [string, number][] {
  const counts = new Map<string, number>()
  for (const group of groups) counts.set(key(group), (counts.get(key(group)) ?? 0) + 1)
  return [...counts]
}

/** "2 nesta fatura e 1 em fevereiro de 2027", `month` being the one on screen. */
export function placesText(groups: Group[], month?: string): string {
  return listText(
    countBy(groups, (group) => group.month).map(
      ([each, count]) => `${count} ${each === month ? 'nesta fatura' : `em ${monthName(each)}`}`,
    ),
  )
}

/** "1 em Outros e 2 em Educação" */
export function categoriesText(groups: Group[]): string {
  return listText(
    countBy(groups, ({ category }) => category ?? 'sem categoria').map(
      ([name, count]) => `${count} em ${name}`,
    ),
  )
}
