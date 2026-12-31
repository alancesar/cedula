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

/** What came back for a change: nothing at all is `lost`. */
export type Answer = 'saved' | 'lost' | { code: string; message: string }

export type Facts = {
  change: Change
  answer: Answer
  /** The names on screen when it was sent. */
  before: string[]
  /** The names stored after it, or null if they could not be read. */
  now: string[] | null
}

type Text = { title: string; text: string }

export type Report =
  /** `name` is the category's name from now on. */
  | { kind: 'saved'; text: string; name: string }
  | ({ kind: 'notice'; canVerify?: boolean } & Text)
  /** For where the name was typed. */
  | { kind: 'field'; text: string }
  /** The question about the removal comes back. */
  | { kind: 'new-numbers'; text: string }

/** The category that a change is about, as it was called before it. */
export const nameOf = ({ kind, name }: Change) => (kind === 'create' ? cleanName(name) : name)

/**
 * The only place that says whether something was saved or removed, and only when
 * the facts settle it. An older change without an answer can still be saved at any
 * time, so a refusal says that this one was refused, not that nothing changed.
 */
export function reportOf({ change, answer, before, now }: Facts): Report {
  const { kind } = change
  const name = nameOf(change)
  const newName = kind === 'rename' ? cleanName(change.newName) : name
  if (answer === 'saved' || answer === 'lost') {
    const verdict = answer === 'saved' ? 'saved' : now === null ? 'unread' : judge(change, before, now)
    if (verdict === 'saved') {
      const saved = {
        create: `Categoria ${name} criada.`,
        rename: `${name} agora se chama ${newName}.`,
        remove: `Categoria ${name} removida.`,
      }[kind]
      const start = answer === 'lost' ? 'O aplicativo não respondeu, mas a mudança foi salva. ' : ''
      return { kind: 'saved', text: start + saved, name: newName }
    }
    const start = 'O aplicativo não respondeu, e'
    if (verdict === 'not-saved') {
      const list = {
        create: `“${name}” não está na lista`,
        rename: `${name} continua com o mesmo nome`,
        remove: `${name} continua na lista`,
      }[kind]
      const title = 'A mudança não aparece como salva'
      return { kind: 'notice', title, text: `${start} ${list}. Tente de novo.` }
    }
    const what = {
      create: `a criação de “${name}”`,
      rename: `a mudança de ${name} para “${newName}”`,
      remove: `a remoção de ${name}`,
    }[kind]
    const title = 'Não deu para confirmar a mudança'
    return verdict === 'unread'
      ? { kind: 'notice', title, text: `${start} ${what} pode ter sido salva ou não.`, canVerify: true }
      : {
          kind: 'notice',
          title,
          text: `${start} a lista não mostra se ${what} foi salva. Confira antes de tentar de novo.`,
        }
  }
  const isGone = answer.code === 'unknown_category' || (now !== null && !now.includes(name))
  if (kind !== 'create' && isGone) return { kind: 'notice', ...goneNotice(name, newName) }
  if (kind !== 'remove') return { kind: 'field', text: answer.message }
  if (answer.code === 'category_changed') {
    return { kind: 'new-numbers', text: newNumbersText(now === null) }
  }
  return { kind: 'notice', title: `A remoção de ${name} foi recusada`, text: answer.message }
}

/** `typed` is what was in the name's field, which goes away with the row. */
export function goneNotice(name: string, typed: string): Text {
  const text = cleanName(typed)
  return {
    title: `A categoria ${name} não existe mais`,
    text: `Confira a lista.${text === '' || text === name ? '' : ` O nome digitado foi “${text}”.`}`,
  }
}

export const newNumbersText = (isUnread: boolean) =>
  `Os números mudaram, e nada foi removido. ${isUnread ? 'Não foi possível ler os novos.' : 'Confira de novo.'}`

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
