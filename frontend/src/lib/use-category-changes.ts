import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ApiError } from '@/lib/api'
import {
  categoriesSummaryQuery,
  sendChange,
  type CategoriesSummary,
  type CategorySummary,
  type Change,
} from '@/lib/categories-api'
import { goneNotice, nameOf, reportOf, type Answer } from '@/lib/category-changes'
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
}

/** A category has at most one, about the last thing known of it. */
export type Notice = {
  id: number
  about: string
  title: string
  text: string
  /** Its text depends on what is stored, and could not be decided yet. */
  canVerify?: boolean
  /** A change without an answer: each new reading decides again what to say. */
  lost?: { change: Change; before: string[] }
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
  notices: Notice[]
  focus: FocusTarget | null
}

const initial: State = {
  open: null,
  created: { text: '', error: null },
  busy: null,
  held: null,
  saved: null,
  notices: [],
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
    update({ busy: change, held: data, saved: null })
    let answer: Answer = 'saved'
    try {
      await sendChange(change)
    } catch (cause) {
      answer = cause instanceof ApiError ? { code: cause.code, message: cause.message } : 'lost'
    }
    // Even when the user left, and after a refusal: the screen may be outdated.
    await queryClient.invalidateQueries()
    if (isHere.current) settle(change, before, answer)
  }

  /** Shows what is known of a change, instead of what was known of its category. */
  function settle(change: Change, before: string[], answer: Answer) {
    const now = freshSummary()
    const { open, created, notices } = latest.current
    const report = reportOf({ change, answer, before, now: now && namesOf(now) })
    const about = nameOf(change)
    const next: Partial<State> = {
      busy: null,
      held: null,
      notices: notices.filter(
        (each) => each.about !== about && !(report.kind === 'saved' && each.about === report.name),
      ),
      focus:
        change.kind === 'create'
          ? { id: ++lastId, kind: 'new-name' }
          : open && { id: ++lastId, kind: 'open-row' },
    }
    // Typed text stays in its field until it is saved, or its category is gone.
    const isOpen = change.kind !== 'create' && open?.category.name === change.name
    if (report.kind === 'saved') {
      next.saved = { id: ++lastId, text: report.text }
      if (change.kind === 'create') {
        if (created.text === change.name) next.created = { text: '', error: null }
      } else if (isOpen && (change.kind === 'remove' ? open.kind === 'remove' : open.text === change.newName)) {
        next.open = null
      }
      if (change.kind === 'rename') next.focus = { id: ++lastId, kind: 'row', name: report.name }
    } else if (report.kind === 'notice') {
      const { title, text, canVerify } = report
      const lost = answer === 'lost' ? { change, before } : undefined
      next.notices!.push({ id: ++lastId, about, title, text, canVerify, lost })
      if (isOpen && now && !namesOf(now).includes(change.name)) next.open = null
    } else if (report.kind === 'new-numbers') {
      if (isOpen) next.open = askAgain(open, now)
      next.focus = null
    } else if (change.kind === 'create') {
      next.created = { ...created, error: report.text }
    } else if (isOpen) {
      next.open = { ...open, error: report.text }
    }
    update(next)
  }

  /** Another question, which has to be read and answered again. */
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
  const review = useEffectEvent(() => {
    const now = freshSummary()
    if (latest.current.busy || !now) return
    for (const { lost, text } of latest.current.notices) {
      if (!lost) continue
      const report = reportOf({ ...lost, answer: 'lost', now: namesOf(now) })
      if (report.text !== text) settle(lost.change, lost.before, 'lost')
    }
    const { open, notices } = latest.current
    if (!open) return
    const { name } = open.category
    if (namesOf(now).includes(name)) {
      if (open.numbers === 'unread') update({ open: askAgain(open, now) })
      return
    }
    // What is said of a lost change already counts with the category being gone.
    const isSaid = notices.some(({ about, lost }) => lost && about === name)
    const others = notices.filter(({ about }) => about !== name)
    const notice = { id: ++lastId, about: name, ...goneNotice(name, open.text) }
    update({ open: null, notices: isSaid ? notices : [...others, notice] })
  })
  useEffect(() => review(), [dataUpdatedAt, state.busy])

  function dismiss(id: number) {
    update({ notices: latest.current.notices.filter((each) => each.id !== id) })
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
