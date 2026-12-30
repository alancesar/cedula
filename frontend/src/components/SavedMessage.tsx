import type { ReactNode } from 'react'

/**
 * What was just saved, for a few seconds. Keep it on the page while empty, or
 * screen readers may miss the text. It is over the page, so that the rows do not
 * move under the pointer.
 */
export function SavedMessage({ children }: { children: ReactNode }) {
  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 bottom-6 z-20 flex justify-center px-6"
    >
      {children && (
        <p className="max-w-200 rounded-sm border border-foreground bg-card px-4.5 py-3 text-sm font-medium wrap-anywhere shadow-md">
          {children}
        </p>
      )}
    </div>
  )
}
