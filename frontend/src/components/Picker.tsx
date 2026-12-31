import { useEffect, useEffectEvent, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { Command, CommandInput, CommandList } from '@/components/ui/command'
import { PopoverContent, PopoverTrigger } from '@/components/ui/popover'

/** The state of a menu with search. While `isLocked`, it does not open. */
export function usePicker(
  isLocked: boolean,
  onMenuOpenChange: (isOpen: boolean) => void,
  onClear: () => void,
) {
  const [isOpen, setIsOpen] = useState(false)
  const isOpenNow = useRef(false)
  const report = useEffectEvent(onMenuOpenChange)
  // Its row can go away while it is open.
  useEffect(() => {
    if (!isOpen) return
    isOpenNow.current = true
    report(true)
    return () => {
      isOpenNow.current = false
      report(false)
    }
  }, [isOpen])

  function onOpenChange(next: boolean) {
    if (next && isLocked) return
    if (next) onClear()
    setIsOpen(next)
  }

  return { popover: { open: isOpen, onOpenChange }, isOpenNow: () => isOpenNow.current }
}

/** Why a choice cannot be made now. The menu can be open when its row is locked. */
export function lockText(isLocked: boolean, isSaving: boolean): string {
  if (isSaving) return 'Salvando…'
  return isLocked ? 'Atualize a lista antes de escolher.' : ''
}

/** The key that chose an item, still held, must not open the menu again or choose. */
function ignoreHeldKey(event: KeyboardEvent) {
  if (event.repeat && (event.key === 'Enter' || event.key === ' ')) event.preventDefault()
}

export function PickerTrigger({ children }: { children: ReactNode }) {
  return (
    <PopoverTrigger asChild onKeyDown={ignoreHeldKey}>
      {children}
    </PopoverTrigger>
  )
}

export function PickerContent({
  label,
  text,
  onTextChange,
  selected,
  notice,
  children,
}: {
  label: string
  text: string
  onTextChange: (text: string) => void
  /** The value of the item highlighted when it opens, instead of the first. */
  selected?: string
  /** Below the field: what is being saved, or why it was not. */
  notice?: ReactNode
  children: ReactNode
}) {
  return (
    <PopoverContent align="start" aria-label={label} className="w-80 gap-0 p-0 ring-input">
      {/* The names are filtered here, without accents. */}
      <Command shouldFilter={false} loop label={label} defaultValue={selected}>
        <CommandInput
          value={text}
          onValueChange={onTextChange}
          aria-label={label}
          placeholder={label}
          onKeyDown={ignoreHeldKey}
        />
        {notice}
        <CommandList
          label={label}
          className="max-h-[min(30rem,calc(var(--radix-popover-content-available-height)-4rem))]"
        >{children}</CommandList>
      </Command>
    </PopoverContent>
  )
}
