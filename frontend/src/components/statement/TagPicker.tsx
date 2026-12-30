import { useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { PickerContent, usePicker } from '@/components/statement/Picker'
import { CommandGroup, CommandItem } from '@/components/ui/command'
import { Popover } from '@/components/ui/popover'
import { findNames } from '@/lib/fold'
import { cleanTag, sameTag } from '@/lib/tag-name'
import { tagsQuery } from '@/lib/transactions-api'

export type TagChange = { add: string[]; remove: string[] }

/** It stays open: each choice is saved on its own, and there can be several tags. */
export function TagPicker({
  children,
  current,
  onlyInIof = [],
  canRemove = true,
  isLocked,
  isSaving,
  onMenuOpenChange,
  onChange,
}: {
  /** The `PickerTrigger`. */
  children: ReactNode
  /** The tags that every chosen row has. */
  current: string[]
  /** Tags of the purchase's IOF lines alone, which can only be removed here. */
  onlyInIof?: string[]
  /** False for several rows at once, where a tag is only added. */
  canRemove?: boolean
  isLocked: boolean
  isSaving: boolean
  onMenuOpenChange: (isOpen: boolean) => void
  /** `onRefusal` returns whether this menu could still show the message. */
  onChange: (change: TagChange, onRefusal: (message: string) => boolean) => boolean
}) {
  const [text, setText] = useState('')
  const [refusal, setRefusal] = useState<{ message: string; text: string } | null>(null)
  // The text goes away only after its tag is saved: a refused one can be fixed.
  const [sent, setSent] = useState<string | null>(null)
  const { popover, isOpenNow } = usePicker(isLocked, onMenuOpenChange, () => {
    setText('')
    setRefusal(null)
    setSent(null)
  })
  // There is one menu per row: only the open one asks.
  const { data: used = [], isError } = useQuery({ ...tagsQuery, enabled: popover.open })
  const has = (names: string[], name: string) => names.some((each) => sameTag(each, name))

  if (sent !== null && !isSaving) {
    setSent(null)
    if (refusal === null && text === sent) setText('')
  }

  const names = [...current.filter((name) => !has(used, name)), ...used]
  const found = findNames(names, text)
  const typed = cleanTag(text)
  const canCreate = typed !== '' && !has(names, typed)

  function send(change: TagChange) {
    if (isLocked) return
    setRefusal(null)
    const wasSent = onChange(change, (message) => {
      setRefusal({ message, text })
      return isOpenNow()
    })
    if (wasSent) setSent(text)
  }

  return (
    <Popover {...popover}>
      {children}
      <PickerContent
        label="Buscar ou criar tag"
        text={text}
        onTextChange={(next) => {
          setText(next)
          setRefusal(null)
        }}
        notice={
          <div aria-live="polite" className="px-3 text-sm">
            {isSaving ? (
              <p className="py-2 text-muted-foreground">Salvando…</p>
            ) : (
              refusal && <p className="py-2 font-medium text-destructive">{refusal.message}</p>
            )}
          </div>
        }
      >
        {found.length === 0 && !canCreate && (
          <p className="px-3 py-4 text-muted-foreground">
            {isError ? 'Não foi possível carregar a lista' : 'Digite para criar a primeira tag'}
          </p>
        )}
        <CommandGroup>
          {found.map((name) => {
            const isOn = has(current, name)
            return (
              <CommandItem
                key={name}
                value={`=${name}`}
                data-checked={isOn}
                disabled={isOn && !canRemove}
                onSelect={() => send(isOn ? { add: [], remove: [name] } : { add: [name], remove: [] })}
              >
                <span className="wrap-anywhere">
                  {name}{' '}
                  {isOn && (
                    <span className="sr-only">{canRemove ? '(escolhida, remover)' : '(já em todos)'}</span>
                  )}
                </span>
              </CommandItem>
            )
          })}
          {canCreate && (
            <CommandItem value="create" onSelect={() => send({ add: [typed], remove: [] })}>
              <span className="wrap-anywhere">{`Criar “${typed}”`}</span>
            </CommandItem>
          )}
        </CommandGroup>
        {onlyInIof.length > 0 && typed === '' && (
          <CommandGroup heading="Só no IOF" className="border-t">
            {onlyInIof.map((name) => (
              <CommandItem
                key={name}
                value={`iof=${name}`}
                onSelect={() => send({ add: [], remove: [name] })}
              >
                <span className="wrap-anywhere">{`Remover “${name}” do IOF`}</span>
              </CommandItem>
            ))}
          </CommandGroup>
        )}
      </PickerContent>
    </Popover>
  )
}
