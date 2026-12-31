import { useId, type ComponentProps, type KeyboardEvent } from 'react'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'

/** A category's name, with what is wrong with it right below. Enter confirms. */
export function NameField({
  label,
  value,
  error,
  isLocked,
  onChange,
  onConfirm,
  className,
  ...props
}: Omit<ComponentProps<typeof Input>, 'onChange'> & {
  label: string
  value: string
  error: string | null
  isLocked: boolean
  onChange: (value: string) => void
  onConfirm: () => void
}) {
  const errorId = useId()

  function onKeyDown(event: KeyboardEvent) {
    // A held key was meant for what opened the field, and Enter also ends the
    // composition of a character.
    if (event.key === 'Enter' && !event.repeat && !event.nativeEvent.isComposing) onConfirm()
  }

  return (
    <div className="relative">
      <Input
        aria-label={label}
        aria-invalid={error !== null || undefined}
        aria-describedby={error === null ? undefined : errorId}
        autoComplete="off"
        value={value}
        readOnly={isLocked}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={onKeyDown}
        className={cn('h-10 bg-card px-3.5 text-base md:text-base', className)}
        {...props}
      />
      <div aria-live="polite">
        {error !== null && (
          <p id={errorId} className="pt-1.5 text-sm font-medium wrap-anywhere text-destructive">
            {error}
          </p>
        )}
      </div>
    </div>
  )
}
