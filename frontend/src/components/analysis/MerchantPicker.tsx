import { useState, type Ref } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ChevronDownIcon } from 'lucide-react'
import { PickerContent, PickerTrigger, usePicker } from '@/components/Picker'
import { CommandGroup, CommandItem } from '@/components/ui/command'
import { Popover } from '@/components/ui/popover'
import { merchantsQuery } from '@/lib/analysis-api'
import { findNames } from '@/lib/fold'

const all = 'Todos os estabelecimentos'

/** A menu with search, because there can be hundreds. */
export function MerchantPicker({
  ref,
  value,
  onChange,
}: {
  ref: Ref<HTMLButtonElement>
  value: string | null
  onChange: (merchant: string | null) => void
}) {
  const [text, setText] = useState('')
  const { popover } = usePicker(false, () => {}, () => setText(''))
  const { data: names = [], isError, isSuccess } = useQuery({
    ...merchantsQuery,
    enabled: popover.open,
  })
  const found = findNames(names, text)

  function choose(merchant: string | null) {
    onChange(merchant)
    popover.onOpenChange(false)
  }

  return (
    <Popover {...popover}>
      <PickerTrigger>
        {/* It looks like the selects beside it. */}
        <button
          ref={ref}
          type="button"
          aria-label={`Estabelecimento: ${value ?? all}`}
          className="flex h-10 max-w-75 items-center gap-2.5 rounded-sm border border-input bg-card px-3.5 text-sm font-medium outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring"
        >
          <span title={value ?? undefined} className="truncate">{value ?? all}</span>
          <ChevronDownIcon aria-hidden="true" className="size-3.5 shrink-0 stroke-3" />
        </button>
      </PickerTrigger>
      <PickerContent
        label="Buscar estabelecimento"
        text={text}
        onTextChange={setText}
        selected={value === null ? undefined : `=${value}`}
      >
        {text.trim() === '' && (
          <CommandGroup>
            <CommandItem value="all" data-checked={value === null} onSelect={() => choose(null)}>
              {all}
            </CommandItem>
          </CommandGroup>
        )}
        {found.length === 0 && (
          <p className="px-3 py-4 text-muted-foreground">
            {names.length > 0
              ? 'Nenhum estabelecimento com esse nome'
              : isError
                ? 'Não foi possível carregar a lista'
                : isSuccess
                  ? 'Nenhum estabelecimento nas faturas'
                  : 'Carregando…'}
          </p>
        )}
        <CommandGroup>
          {found.map((name) => (
            <CommandItem
              key={name}
              value={`=${name}`}
              data-checked={name === value}
              onSelect={() => choose(name)}
            >
              <span className="wrap-anywhere">{name}</span>
            </CommandItem>
          ))}
        </CommandGroup>
      </PickerContent>
    </Popover>
  )
}
