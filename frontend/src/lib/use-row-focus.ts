import { useEffect, useRef, type FocusEvent } from 'react'

type Place = { element: Element; ref: string | null; control: string | null; order: string[] }

/**
 * Keeps the keyboard where the user was. When the control with the focus goes away
 * with its row, the focus goes to the same control of the next row that has it.
 * Rows have `data-ref`, and their controls `data-control`.
 */
export function useRowFocus() {
  const pageRef = useRef<HTMLDivElement>(null)
  const resultRef = useRef<HTMLDivElement>(null)
  const last = useRef<Place>(null)

  const rowRefs = () =>
    [...(pageRef.current?.querySelectorAll('tr[data-ref]') ?? [])].map(
      (row) => row.getAttribute('data-ref')!,
    )

  function onFocus(event: FocusEvent<HTMLDivElement>) {
    // A menu is a child in React only, and gives the focus back.
    if (!event.currentTarget.contains(event.target)) return
    last.current = {
      element: event.target,
      ref: event.target.closest('[data-ref]')?.getAttribute('data-ref') ?? null,
      control: event.target.closest('[data-control]')?.getAttribute('data-control') ?? null,
      order: rowRefs(),
    }
  }

  function restore() {
    const place = last.current
    if (!place) return
    if (place.element.isConnected) return (place.element as HTMLElement).focus({ preventScroll: true })
    findNext(place)?.focus({ preventScroll: place.ref === null })
  }

  function findNext({ ref, control, order }: Place): HTMLElement | null {
    const result = resultRef.current
    if (ref === null || result === null) return result
    const find = (each: string) =>
      result.querySelector<HTMLElement>(
        `tr[data-ref="${CSS.escape(each)}"] [data-control="${control ?? 'category'}"]`,
      )
    const start = order.indexOf(ref)
    const known = [...order.slice(start), ...order.slice(0, start).reverse()]
    // The last ones are for a list that was replaced whole.
    for (const each of [...known, ...rowRefs()]) {
      const found = find(each)
      if (found) return found
    }
    return result.querySelector<HTMLElement>('[data-empty-action]') ?? result
  }

  /** For after a render: the control may have gone with it. */
  function restoreIfLost() {
    if (last.current?.element.isConnected === false && document.activeElement === document.body) {
      restore()
    }
  }
  useEffect(restoreIfLost)

  return { pageRef, resultRef, onFocus, restore, restoreIfLost }
}
