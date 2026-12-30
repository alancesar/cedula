import { useEffect } from 'react'

export const pageTitleId = 'titulo-da-pagina'

/**
 * The page's only `h1`. It also names the browser tab and, through its id, the
 * layout's `<main>`, so that the three always agree, even when a page breaks.
 */
export function PageTitle({
  children,
  isHidden = false,
}: {
  children: string
  /** Where the design has no title. It is still read and still names the page. */
  isHidden?: boolean
}) {
  useEffect(() => {
    document.title = `${children} · Finance`
  }, [children])

  return (
    <h1
      id={pageTitleId}
      className={isHidden ? 'sr-only' : 'font-display text-4xl font-extrabold tracking-[-0.02em]'}
    >
      {children}
    </h1>
  )
}
