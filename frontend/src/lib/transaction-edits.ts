import { request } from '@/lib/api'
import { sameTag } from '@/lib/tag-name'
import type { Group, TransactionList } from '@/lib/transactions-api'

/** What the user chose, for rows as they were on screen. */
export type Edit = { groups: Group[] } & (
  | { kind: 'category'; category: string | null }
  | { kind: 'tags'; add: string[]; remove: string[] }
)

type CategoryResult = {
  changed_count: number
  /** The merchants' other transactions with another category, left as they were. */
  older: { uncategorized: string[]; other_category: string[] }
}

export const lineName = ({ merchant, description }: Group) => merchant ?? description

const refsOf = (groups: Group[]) => groups.map(({ ref }) => ref)

function send<T>(method: string, path: string, body: unknown): Promise<T> {
  return request<T>(path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

/** Saves the edit and returns the refs of the others the user can be asked about. */
export async function sendEdit(edit: Edit): Promise<string[]> {
  const refs = refsOf(edit.groups)
  if (edit.kind === 'tags') {
    await send('PATCH', '/api/transactions/tags', { refs, add: edit.add, remove: edit.remove })
    return []
  }
  const { older } = await send<CategoryResult>('PUT', '/api/transactions/category', {
    refs,
    category: edit.category,
  })
  return [...older.uncategorized, ...older.other_category]
}

/** Every transaction of every statement, as it is now. */
export async function readAll(signal?: AbortSignal): Promise<Group[]> {
  return (await request<TransactionList>('/api/transactions', {}, signal)).transactions
}

/**
 * The same others that the API lists after a category change, for when its answer
 * was lost. Mirrored from `change_category` in backend/app/editing.py; both are
 * tested with backend/tests/older_cases.json.
 */
export function findOthers(edit: Edit, all: Group[]): string[] {
  if (edit.kind === 'tags') return []
  const refs = new Set(refsOf(edit.groups))
  const merchants = new Set(edit.groups.map(({ merchant }) => merchant))
  return refsOf(
    all.filter(
      ({ ref, merchant, category }) =>
        merchant !== null &&
        merchants.has(merchant) &&
        !refs.has(ref) &&
        category !== edit.category,
    ),
  )
}

/**
 * Whether an edit without an answer was saved, going by what is stored now. It is
 * unknown when saving it would change nothing that can be seen, or when something
 * else changed the same rows.
 */
export function judge(edit: Edit, all: Group[]): 'saved' | 'not-saved' | 'unknown' {
  const stored = new Map(all.map((group) => [group.ref, group]))
  const now = edit.groups.map(({ ref }) => stored.get(ref))
  if (!now.every((group) => group !== undefined)) return 'unknown'
  if (edit.groups.every((group) => isDone(edit, group))) return 'unknown'
  if (now.every((group) => isDone(edit, group))) return 'saved'
  return now.every((group, index) => looksSame(group, edit.groups[index])) ? 'not-saved' : 'unknown'
}

function isDone(edit: Edit, group: Group): boolean {
  const lines = [group, ...group.iofs]
  if (edit.kind === 'category') return lines.every(({ category }) => category === edit.category)
  const has = (tags: string[], name: string) => tags.some((tag) => sameTag(tag, name))
  return (
    edit.add.every((name) => has(group.tags, name)) &&
    !edit.remove.some((name) => lines.some(({ tags }) => has(tags, name)))
  )
}

function looksSame(one: Group, other: Group): boolean {
  const text = (group: Group) =>
    JSON.stringify([group, ...group.iofs].map(({ category, tags }) => [category, tags]))
  return text(one) === text(other)
}
