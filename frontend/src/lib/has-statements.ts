import { useLayoutEffect } from 'react'
import { useOutletContext } from 'react-router'

export type LayoutContext = {
  reportStatements: (hasStatements: boolean | undefined) => void
}

/**
 * Tells the layout whether there are statements, as this page knows it. Undefined
 * is "unknown", which it also becomes when the page goes away.
 */
export function useReportStatements(hasStatements: boolean | undefined) {
  const { reportStatements } = useOutletContext<LayoutContext>()
  useLayoutEffect(() => {
    reportStatements(hasStatements)
    return () => reportStatements(undefined)
  }, [reportStatements, hasStatements])
}
