import type { Ref } from 'react'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'

/** As a query has it: without data and without an error, it is still loading. */
export type NameOptions = { data: string[] | undefined; isError: boolean }

/** A menu of names, which can be any text: "=" tells them from the first option. */
export function NameSelect({
  ref,
  label,
  all,
  value,
  options,
  isSame = Object.is,
  onOpenChange,
  onChange,
}: {
  ref: Ref<HTMLButtonElement>
  label: string
  all: string
  value: string | null
  options: NameOptions
  /** Categories must be exact; tags have their own rule. */
  isSame?: (one: string, other: string) => boolean
  onOpenChange?: (isOpen: boolean) => void
  onChange: (value: string | null) => void
}) {
  const names = options.data ?? []
  // The address can have a name that is not listed.
  const chosen = value === null ? null : (names.find((name) => isSame(name, value)) ?? value)

  return (
    <Select
      value={chosen === null ? 'all' : `=${chosen}`}
      onOpenChange={onOpenChange}
      onValueChange={(next) => onChange(next === 'all' ? null : next.slice(1))}
    >
      <SelectTrigger
        ref={ref}
        aria-label={label}
        className="max-w-75 gap-2.5 text-sm data-[size=default]:h-10"
      >
        <SelectValue>
          <span title={chosen ?? undefined} className="block truncate">{chosen ?? all}</span>
        </SelectValue>
      </SelectTrigger>
      <SelectContent position="popper" align="start" className="max-w-100">
        <SelectItem value="all">{all}</SelectItem>
        {chosen !== null && !names.includes(chosen) && (
          <SelectItem value={`=${chosen}`}>{chosen}</SelectItem>
        )}
        {names.map((name) => (
          <SelectItem key={name} value={`=${name}`}>
            {name}
          </SelectItem>
        ))}
        {options.isError && !options.data && (
          <SelectItem value="error" disabled>
            Não foi possível carregar a lista
          </SelectItem>
        )}
      </SelectContent>
    </Select>
  )
}
