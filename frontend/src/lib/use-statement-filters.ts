import { useEffect, useEffectEvent, useState } from 'react'
import { useLocation, useNavigationType, useSearchParams } from 'react-router'
import {
  cleanSearch,
  readFilters,
  writeFilters,
  type StatementFilters,
} from '@/lib/statement-link'

const searchDelayMs = 300

type Draft = {
  text: string
  /** The history entry it is for. */
  key: string
  /** Whether this visit to the field created that entry: more typing replaces it. */
  isOwnEntry: boolean
}

/**
 * Whether the browser is already at another history entry than the one on
 * screen: the address changes before React renders the page for it. The router
 * writes each entry's key in the browser's history, but not for the first one.
 * A router in memory writes nothing there.
 */
function hasLeft(key: string): boolean {
  const entry = window.history.state as { key?: string } | null
  return entry !== null && (entry.key ?? 'default') !== key
}

/** The address is the only source of the filters; this adds the text being typed. */
export function useStatementFilters() {
  const [params, setParams] = useSearchParams()
  const { key, state } = useLocation() as { key: string; state: { typedIn?: string } | null }
  const navigationType = useNavigationType()
  const filters = readFilters(params)
  const [stored, setDraft] = useState<Draft | null>(null)

  let draft = stored
  if (stored && stored.key !== key) {
    // The address changed. If this field did it, the text goes on, with whatever
    // was typed since; if anything else did, the text is old. Back and Forward
    // (POP) reach entries that this field created long ago.
    const isOwn = navigationType !== 'POP' && state?.typedIn === stored.key
    draft = isOwn ? { ...stored, key, isOwnEntry: true } : null
    setDraft(draft)
  }
  const typed = draft ? cleanSearch(draft.text) : filters.search
  const isPending = typed !== filters.search

  function commitSearch() {
    if (!isPending || hasLeft(key)) return
    setParams(writeFilters({ ...filters, search: typed }), {
      replace: draft?.isOwnEntry,
      state: { typedIn: key },
      preventScrollReset: true,
    })
  }

  /** Every change is a history entry, and takes the text still being typed along. */
  function change(changes: Partial<StatementFilters>) {
    setParams(writeFilters({ ...filters, search: typed, ...changes }), {
      preventScrollReset: true,
    })
  }

  return {
    filters,
    change,
    clear: () => change({ search: null, category: null, tag: null, uncategorized: false }),
    search: {
      text: draft ? draft.text : (filters.search ?? ''),
      type: (text: string) =>
        setDraft((now) => ({ text, key, isOwnEntry: now?.key === key && now.isOwnEntry })),
      commit: commitSearch,
      /** Tells one text not yet applied from another. Null when there is none. */
      pending: isPending ? `${key} ${typed}` : null,
      startVisit: () => setDraft((now) => now && { ...now, isOwnEntry: false }),
    },
  }
}

export type StatementFiltersControl = ReturnType<typeof useStatementFilters>

/**
 * Applies the typed text some time after the last key. Not while the user is
 * leaving: it would be a navigation, and cancel that one. Leaving drops the text.
 */
export function useDelayedSearch({ pending, commit }: StatementFiltersControl['search'], isLeaving: boolean) {
  const commitLater = useEffectEvent(commit)
  useEffect(() => {
    if (pending === null || isLeaving) return
    const timer = setTimeout(() => commitLater(), searchDelayMs)
    return () => clearTimeout(timer)
  }, [pending, isLeaving])
}
