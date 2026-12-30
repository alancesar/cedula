import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ApiError } from '@/lib/api'
import {
  categoriesSummaryQuery,
  readSummary,
  sendChange,
  type CategoriesSummary,
  type CategorySummary,
  type Change,
} from '@/lib/categories-api'
import { judge, lostText, savedText, type Verdict } from '@/lib/category-changes'
import { cleanName } from '@/lib/names'

/** The row being renamed or whose removal is being asked about. */
export type OpenRow = {
  id: number
  kind: 'rename' | 'remove'
  /** As it was when the row opened: the question must not change by itself. */
  category: CategorySummary
  /** The names on screen at that time, so that no row moves meanwhile. */
  order: string[]
  text: string
  error: string | null
  /**
   * `new` when the question came back because its numbers were no longer true, and
   * `unread` while the new ones could not be read: `category` still has the old.
   */
  numbers: 'shown' | 'new' | 'unread'
  /** A change of this category had no answer: it may still turn out to be saved. */
  isUncertain: boolean
}

type Unverified = { change: Change; before: string[]; readAt: number }

export type Problem = {
  id: number
  title: string
  text: string
  /** Asks again what is stored. A change is never sent again by itself. */
  unverified?: Unverified
}

/** Where the keyboard goes next, if the user has not taken it elsewhere. */
export type FocusTarget = { id: number } & (
  | { kind: 'new-name' }
  | { kind: 'open-row' }
  | { kind: 'row'; name: string }
)

type State = {
  open: OpenRow | null
  created: { text: string; error: string | null }
  /** On its way, or being read again. Until it ends, nothing else is sent. */
  busy: Change | null
  /** What stays on screen meanwhile, so that everything changes at once. */
  held: CategoriesSummary | null
  saved: { id: number; text: string } | null
  problems: Problem[]
  focus: FocusTarget | null
}

type Outcome = { result: Verdict | 'unread' } | { result: 'refused'; error: ApiError }

const initial: State = {
  open: null,
  created: { text: '', error: null },
  busy: null,
  held: null,
  saved: null,
  problems: [],
  focus: null,
}

const emptyName = 'Digite um nome.'
const staleList = 'Atualize a lista antes de salvar.'
/** The saved message is for the eyes; screen readers hear it once. */
const savedMs = 8000

let lastId = 0

/**
 * The categories and what the user is doing with them. One change is sent at a
 * time, and it only shows as saved after the API answers and the list is read
 * again. If the page closes, a late answer still refreshes the other pages' data.
 */
export function useCategoryChanges() {
  const queryClient = useQueryClient()
  const { data, error, refetch, isFetching, dataUpdatedAt } = useQuery(categoriesSummaryQuery)
  const [state, setState] = useState(initial)
  // Two events can come before React renders again: actions decide on this.
  const latest = useRef(state)
  const isHere = useRef(false)
  useEffect(() => {
    isHere.current = true
    return () => {
      isHere.current = false
    }
  }, [])

  function update(change: Partial<State>) {
    latest.current = { ...latest.current, ...change }
    setState(latest.current)
  }

  const shown = state.held ?? data
  const summary = shown && { ...shown, categories: inOrder(shown.categories, state.open) }
  const isBlocked = state.busy !== null || error !== null

  const summaryState = () => queryClient.getQueryState(categoriesSummaryQuery.queryKey)

  /** The list, unless what is in memory is older than the last change. */
  function freshSummary(): CategoriesSummary | null {
    const query = summaryState()
    return query?.data && !query.isInvalidated ? query.data : null
  }

  function openRow(kind: OpenRow['kind'], category: CategorySummary) {
    if (latest.current.busy || error || !summary) return
    const order = summary.categories.map(({ name }) => name)
    update({
      open: {
        id: ++lastId,
        kind,
        category,
        order,
        text: category.name,
        error: null,
        numbers: 'shown',
        isUncertain: false,
      },
    })
  }

  function closeRow() {
    if (!latest.current.busy) update({ open: null })
  }

  // Only the text that is being saved is locked.
  function typeNewName(text: string) {
    if (latest.current.busy?.kind !== 'create') update({ created: { text, error: null } })
  }

  function typeName(text: string) {
    const { open, busy } = latest.current
    if (open && (!busy || busy.kind === 'create')) update({ open: { ...open, text, error: null } })
  }

  function create() {
    const { created, busy } = latest.current
    if (busy) return
    const problem = cleanName(created.text) === '' ? emptyName : error ? staleList : null
    if (problem) {
      return update({
        created: { ...created, error: problem },
        focus: { id: ++lastId, kind: 'new-name' },
      })
    }
    void send({ kind: 'create', name: created.text })
  }

  function rename() {
    const { open, busy } = latest.current
    if (busy || open?.kind !== 'rename') return
    const name = cleanName(open.text)
    if (name === open.category.name) return closeRow()
    const problem = name === '' ? emptyName : error ? staleList : null
    if (problem) {
      return update({
        open: { ...open, error: problem },
        focus: { id: ++lastId, kind: 'open-row' },
      })
    }
    void send({ kind: 'rename', name: open.category.name, newName: open.text })
  }

  function remove() {
    const { open, busy } = latest.current
    if (busy || error || open?.kind !== 'remove' || open.numbers === 'unread') return
    const { name, transaction_count, merchant_count } = open.category
    void send({
      kind: 'remove',
      name,
      transactionCount: transaction_count,
      merchantCount: merchant_count,
    })
  }

  async function send(change: Change) {
    if (!data) return
    const before = namesOf(data)
    update({
      busy: change,
      held: data,
      saved: null,
      // What is stored will no longer tell whether the older change was saved.
      problems: latest.current.problems.map(({ id, title, text }) => ({ id, title, text })),
    })
    let outcome: Outcome
    let wasLost = false
    try {
      await sendChange(change)
      outcome = { result: 'saved' }
    } catch (cause) {
      wasLost = !(cause instanceof ApiError)
      outcome =
        cause instanceof ApiError ? { result: 'refused', error: cause } : await verify(change, before)
    }
    await finish(change, before, outcome, wasLost)
  }

  /** Reads what is stored after an answer was lost. */
  async function verify(change: Change, before: string[]): Promise<Outcome> {
    // Nobody is left to be told.
    if (!isHere.current) return { result: 'unread' }
    try {
      return { result: judge(change, before, namesOf(await readSummary())) }
    } catch {
      return { result: 'unread' }
    }
  }

  /** From the button, when not even the reading had an answer. */
  async function verifyAgain({ id, unverified }: Problem) {
    const { busy, problems } = latest.current
    if (busy || !unverified || !problems.some((each) => each.id === id)) return
    const { change, before } = unverified
    update({ busy: change, held: data ?? null, problems: without(problems, id) })
    await finish(change, before, await verify(change, before), true)
  }

  async function finish(change: Change, before: string[], outcome: Outcome, wasLost: boolean) {
    // Even when the user left, and after a refusal: the screen may be outdated.
    await queryClient.invalidateQueries()
    if (!isHere.current) return
    const isKnown = outcome.result === 'saved' || outcome.result === 'refused'
    const now = freshSummary()
    // This reading is newer, and the change may have been saved only now.
    if (!isKnown && now) outcome = { result: judge(change, before, namesOf(now)) }
    conclude(change, before, outcome, wasLost)
  }

  function conclude(change: Change, before: string[], outcome: Outcome, wasLost: boolean) {
    const now = freshSummary()
    const { open, created, problems } = latest.current
    const next: Partial<State> = { busy: null, held: null }
    // Typed text stays wherever it is until its change is known to be saved.
    if (change.kind === 'create') next.focus = { id: ++lastId, kind: 'new-name' }
    else if (open) next.focus = { id: ++lastId, kind: 'open-row' }

    if (outcome.result === 'saved') {
      const text = savedText(change)
      next.saved = {
        id: ++lastId,
        text: wasLost ? `O aplicativo não respondeu, mas a mudança foi salva. ${text}` : text,
      }
      if (change.kind === 'create') {
        // After "Verificar", the field may have another name already.
        if (created.text === change.name) next.created = { text: '', error: null }
      } else {
        if (open?.category.name === change.name) next.open = null
        next.focus =
          change.kind === 'rename'
            ? { id: ++lastId, kind: 'row', name: cleanName(change.newName) }
            : null
      }
    } else if (outcome.result !== 'refused') {
      const unverified = { change, before, readAt: summaryState()?.dataUpdatedAt ?? 0 }
      if (change.kind !== 'create' && open?.category.name === change.name) {
        const isGone = now !== null && !namesOf(now).includes(change.name)
        // The notice below says all that is known about a row that is gone.
        next.open = isGone ? null : { ...open, isUncertain: true }
      }
      next.problems = [
        ...problems,
        {
          id: ++lastId,
          ...lostText(change, outcome.result),
          ...(outcome.result === 'unread' && { unverified }),
        },
      ]
    } else if (change.kind === 'create') {
      next.created = { ...created, error: outcome.error.message }
    } else if (open?.kind === 'rename') {
      next.open = { ...open, error: outcome.error.message }
    } else {
      if (open && outcome.error.code === 'category_changed') {
        // Another question, which has to be read and answered again.
        next.open = askAgain(open, now)
        next.focus = null
      } else {
        next.problems = [
          ...problems,
          { id: ++lastId, title: 'Nada foi removido', text: outcome.error.message },
        ]
      }
    }
    update(next)
  }

  /** If the category is gone, `reviewList` says so. */
  function askAgain(open: OpenRow, now: CategoriesSummary | null): OpenRow {
    const category = now?.categories.find(({ name }) => name === open.category.name)
    return {
      ...open,
      id: ++lastId,
      category: category ?? open.category,
      numbers: category ? 'new' : 'unread',
    }
  }

  /** When the list is read again, whatever the reason. */
  const reviewList = useEffectEvent(() => {
    const { busy, problems } = latest.current
    if (busy || !data) return
    const lost = problems.find(({ unverified }) => unverified)
    if (lost?.unverified && lost.unverified.readAt !== dataUpdatedAt) {
      const { change, before } = lost.unverified
      update({ problems: without(problems, lost.id) })
      conclude(change, before, { result: judge(change, before, namesOf(data)) }, true)
    }
    const row = latest.current.open
    if (!row) return
    if (namesOf(data).includes(row.category.name)) {
      const now = freshSummary()
      if (row.numbers === 'unread' && now) update({ open: askAgain(row, now) })
      return
    }
    const typed = cleanName(row.text)
    const isUnsaved = row.kind === 'rename' && typed !== '' && typed !== row.category.name
    update({
      open: null,
      problems: [
        ...latest.current.problems,
        {
          id: ++lastId,
          title: `A categoria ${row.category.name} não existe mais`,
          text: row.isUncertain
            ? 'Ela foi removida ou renomeada, talvez pela mudança que ficou sem resposta. Confira a lista.'
            : `Ela foi removida ou renomeada em outro lugar.${isUnsaved ? ` “${typed}” não foi salvo.` : ''}`,
        },
      ],
    })
  })
  useEffect(() => reviewList(), [dataUpdatedAt, state.busy])

  function dismiss(id: number) {
    update({ problems: without(latest.current.problems, id) })
  }

  const dismissSaved = useCallback((id: number) => {
    if (latest.current.saved?.id !== id) return
    latest.current = { ...latest.current, saved: null }
    setState(latest.current)
  }, [])
  const { saved } = state
  useEffect(() => {
    if (!saved) return
    const timer = setTimeout(() => dismissSaved(saved.id), savedMs)
    return () => clearTimeout(timer)
  }, [saved, dismissSaved])

  return {
    ...state,
    summary,
    error,
    refetch,
    isFetching,
    isBlocked,
    openRow,
    closeRow,
    typeNewName,
    typeName,
    create,
    rename,
    remove,
    verifyAgain,
    dismiss,
  }
}

export type CategoryChanges = ReturnType<typeof useCategoryChanges>

/** While a row is open, the others stay where they were; new ones come after. */
function inOrder(categories: CategorySummary[], open: OpenRow | null): CategorySummary[] {
  if (!open) return categories
  const place = ({ name, is_system }: CategorySummary) => {
    if (is_system) return Infinity
    const known = open.order.indexOf(name)
    return known < 0 ? open.order.length : known
  }
  return [...categories].sort((one, other) => place(one) - place(other))
}

const namesOf = ({ categories }: CategoriesSummary) => categories.map(({ name }) => name)

function without(problems: Problem[], id: number): Problem[] {
  return problems.filter((each) => each.id !== id)
}
