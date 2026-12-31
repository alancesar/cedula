import type { ComponentProps } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

/**
 * A button for a step that changes data. When blocked it stays focusable, because a
 * `disabled` one drops the focus. The next step's button can appear under the
 * pointer, so the rest of a double click or a held key must not press it too.
 */
export function ActionButton({
  isBlocked = false,
  onClick,
  className,
  ...props
}: Omit<ComponentProps<typeof Button>, 'onClick' | 'onKeyDown'> & {
  isBlocked?: boolean
  onClick: () => void
}) {
  return (
    <Button
      type="button"
      size="lg"
      aria-disabled={isBlocked || undefined}
      onClick={(event) => {
        if (!isBlocked && event.detail <= 1) onClick()
      }}
      onKeyDown={(event) => {
        if (event.repeat && event.key === 'Enter') event.preventDefault()
      }}
      className={cn('aria-disabled:cursor-default aria-disabled:opacity-50', className)}
      {...props}
    />
  )
}
