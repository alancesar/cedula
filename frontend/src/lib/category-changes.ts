import type { Change } from '@/lib/categories-api'
import { cleanName, sameName } from '@/lib/names'
import { transactionsText } from '@/lib/statement-text'

export type Verdict = 'saved' | 'not-saved' | 'unknown'

/**
 * Whether a change without an answer was saved, going by the names stored now and
 * the ones on screen when it was sent.
 */
export function judge(change: Change, before: string[], now: string[]): Verdict {
  if (change.kind === 'create') {
    const name = cleanName(change.name)
    if (!now.some((each) => sameName(each, name))) return 'not-saved'
    if (before.some((each) => sameName(each, name))) return 'unknown'
    // Another spelling is someone else's, and keeps this one from being created.
    return now.includes(name) ? 'saved' : 'not-saved'
  }
  if (now.includes(change.name)) return 'not-saved'
  if (change.kind === 'rename') {
    const newName = cleanName(change.newName)
    return now.includes(newName) && !before.includes(newName) ? 'saved' : 'unknown'
  }
  // With a new name in the list, it may have been renamed elsewhere instead.
  return now.every((name) => before.includes(name)) ? 'saved' : 'unknown'
}

export function savedText(change: Change): string {
  if (change.kind === 'create') return `Categoria ${cleanName(change.name)} criada.`
  if (change.kind === 'rename') return `${change.name} agora se chama ${cleanName(change.newName)}.`
  return `Categoria ${change.name} removida.`
}

function changeText(change: Change): string {
  if (change.kind === 'create') return `a criação de “${cleanName(change.name)}”`
  if (change.kind === 'rename') {
    return `a mudança de ${change.name} para “${cleanName(change.newName)}”`
  }
  return `a remoção de ${change.name}`
}

/** What to say when nothing answered. `unread` is when the list did not come either. */
export function lostText(
  change: Change,
  result: 'not-saved' | 'unknown' | 'unread',
): { title: string; text: string } {
  const start = 'O aplicativo não respondeu, e'
  if (result === 'not-saved') {
    const now =
      change.kind === 'create'
        ? `“${cleanName(change.name)}” não está na lista`
        : change.kind === 'rename'
          ? `${change.name} continua com o mesmo nome`
          : `${change.name} continua na lista`
    return { title: 'A mudança não aparece como salva', text: `${start} ${now}. Tente de novo.` }
  }
  return {
    title: 'Não deu para confirmar a mudança',
    text:
      result === 'unread'
        ? `${start} ${changeText(change)} pode ter sido salva ou não.`
        : `${start} a lista não mostra se ${changeText(change)} foi salva. Confira antes de tentar de novo.`,
  }
}

/** What a removal takes away, in every statement and in the merchants' memory. */
export function removalText(transactionCount: number, merchantCount: number): string {
  const merchants = `${merchantCount} ${merchantCount === 1 ? 'estabelecimento' : 'estabelecimentos'}`
  const lose = (count: number) => `${count === 1 ? 'fica' : 'ficam'} sem categoria.`
  if (transactionCount === 0) {
    return merchantCount === 0
      ? 'Nenhum lançamento nem estabelecimento usa esta categoria.'
      : `Nenhum lançamento muda, e ${merchants} ${lose(merchantCount)}`
  }
  const transactions = `${transactionsText(transactionCount)} em todas as faturas`
  return merchantCount === 0
    ? `${transactions} ${lose(transactionCount)}`
    : `${transactions} e ${merchants} ${lose(2)}`
}
