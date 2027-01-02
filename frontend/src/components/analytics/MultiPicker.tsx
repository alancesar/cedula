import { ChevronDown } from 'lucide-react'
import { useState, type Ref } from 'react'
import { PickerContent, PickerTrigger } from '@/components/Picker'
import { Checkbox } from '@/components/ui/checkbox'
import { CommandEmpty, CommandGroup, CommandItem } from '@/components/ui/command'
import { Popover } from '@/components/ui/popover'
import { fold } from '@/lib/fold'
import { cn } from '@/lib/utils'

/** Multi-select searchable combobox matching Cédula's filter bar style. */
export function MultiPicker({
  ref,
  label,
  allLabel,
  pluralLabel,
  selected,
  options,
  isError,
  isSame = (a, b) => a === b,
  onToggle,
}: {
  ref?: Ref<HTMLButtonElement>
  label: string
  allLabel: string
  pluralLabel: string
  selected: string[]
  options: string[] | undefined
  isError: boolean
  isSame?: (a: string, b: string) => boolean
  onToggle: (value: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')

  const available = options ?? []
  const extras = selected.filter((item) => !available.some((opt) => isSame(opt, item)))
  const allNames = [...extras, ...available]
  const folded = fold(search)
  const visible = folded ? allNames.filter((name) => fold(name).includes(folded)) : allNames

  const hasSelection = selected.length > 0
  const triggerText =
    selected.length === 0
      ? allLabel
      : selected.length === 1
        ? selected[0]
        : `${pluralLabel} (${selected.length})`

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next) setSearch('')
        setOpen(next)
      }}
    >
      <PickerTrigger>
        <button
          ref={ref}
          type="button"
          aria-label={label}
          title={selected.length > 0 ? selected.join(', ') : allLabel}
          className={cn(
            'flex h-10 max-w-64 cursor-pointer items-center gap-2.5 rounded-sm border px-3.5 text-sm outline-offset-2 outline-ring focus-visible:outline-2',
            hasSelection
              ? 'border-chart-1 bg-accent font-semibold text-foreground'
              : 'border-input bg-card font-medium text-foreground hover:bg-accent/50',
          )}
        >
          <span className="truncate">{triggerText}</span>
          <ChevronDown aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
        </button>
      </PickerTrigger>
      <PickerContent label={`Buscar ${pluralLabel.toLowerCase()}`} text={search} onTextChange={setSearch}>
        {isError ? (
          <p className="px-3 py-4 text-sm text-destructive">Não foi possível carregar as opções.</p>
        ) : options === undefined ? (
          <p className="px-3 py-4 text-sm text-muted-foreground">Carregando…</p>
        ) : visible.length === 0 ? (
          <CommandEmpty>Nenhuma opção encontrada.</CommandEmpty>
        ) : (
          <CommandGroup>
            {visible.map((name) => {
              const checked = selected.some((item) => isSame(item, name))
              return (
                <CommandItem
                  key={name}
                  value={name}
                  onSelect={() => onToggle(name)}
                  className="flex cursor-pointer items-center gap-2.5 px-3 py-2 text-sm"
                >
                  <Checkbox checked={checked} tabIndex={-1} aria-hidden="true" />
                  <span className="truncate">{name}</span>
                </CommandItem>
              )
            })}
          </CommandGroup>
        )}
      </PickerContent>
    </Popover>
  )
}
