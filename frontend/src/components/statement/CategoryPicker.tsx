import { useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { lockText, PickerContent, usePicker } from '@/components/statement/Picker'
import { CommandGroup, CommandItem } from '@/components/ui/command'
import { Popover } from '@/components/ui/popover'
import { findNames } from '@/lib/fold'
import { categoriesQuery } from '@/lib/transactions-api'

/** Every choice counts, the current category too: it brings a purchase's IOF along. */
export function CategoryPicker({
  children,
  current,
  hasDifferentIof = false,
  canRemove,
  isLocked,
  isSaving,
  onMenuOpenChange,
  onChoose,
}: {
  /** The `PickerTrigger`. */
  children: ReactNode
  current: string | null
  hasDifferentIof?: boolean
  canRemove: boolean
  isLocked: boolean
  isSaving: boolean
  onMenuOpenChange: (isOpen: boolean) => void
  /** Returns whether the choice was taken. If not, the menu stays open and says why. */
  onChoose: (category: string | null) => boolean
}) {
  const [text, setText] = useState('')
  const { popover } = usePicker(isLocked, onMenuOpenChange, () => setText(''))
  // There is one menu per row: only the open one asks.
  const { data: names = [], isError } = useQuery({ ...categoriesQuery, enabled: popover.open })
  const found = findNames(names, text)

  function choose(category: string | null) {
    if (!isLocked && onChoose(category)) popover.onOpenChange(false)
  }

  return (
    <Popover {...popover}>
      {children}
      <PickerContent
        label="Buscar categoria"
        text={text}
        onTextChange={setText}
        selected={current === null ? undefined : `=${current}`}
        notice={
          <div aria-live="polite" className="px-3 text-sm">
            {isLocked && <p className="py-2 text-muted-foreground">{lockText(isLocked, isSaving)}</p>}
          </div>
        }
      >
        {found.length === 0 && (
          <p className="px-3 py-4 text-muted-foreground">
            {names.length > 0
              ? 'Nenhuma categoria com esse nome'
              : isError
                ? 'Não foi possível carregar a lista'
                : 'Carregando…'}
          </p>
        )}
        <CommandGroup>
          {found.map((name) => (
            <CommandItem
              key={name}
              value={`=${name}`}
              data-checked={name === current}
              onSelect={() => choose(name)}
            >
              <span className="wrap-anywhere">
                {name}{' '}
                {name === current && (
                  <span className="text-muted-foreground">
                    {hasDifferentIof ? '(atual, corrige o IOF)' : '(atual)'}
                  </span>
                )}
              </span>
            </CommandItem>
          ))}
        </CommandGroup>
        {/* Never the first item, which Enter would choose: not before the names come. */}
        {canRemove && names.length > 0 && text.trim() === '' && (
          <CommandGroup className="border-t">
            <CommandItem
              value="remove"
              className="text-destructive data-selected:text-destructive"
              onSelect={() => choose(null)}
            >
              Remover categoria
            </CommandItem>
          </CommandGroup>
        )}
      </PickerContent>
    </Popover>
  )
}
