import type { Ref } from 'react'
import { useQuery, type UseQueryResult } from '@tanstack/react-query'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { sameTag } from '@/lib/tag-name'
import { categoriesQuery, tagsQuery } from '@/lib/transactions-api'
import type { StatementFiltersControl } from '@/lib/use-statement-filters'
import { cn } from '@/lib/utils'

export type FilterBarRefs = {
  search: Ref<HTMLInputElement>
  category: Ref<HTMLButtonElement>
  tag: Ref<HTMLButtonElement>
}

export function FilterBar({
  control: { filters, change, search },
  pendingCount,
  refs,
  onMenuOpenChange,
}: {
  control: StatementFiltersControl
  /** Undefined while the statement is unknown. */
  pendingCount: number | undefined
  refs: FilterBarRefs
  onMenuOpenChange: (isOpen: boolean) => void
}) {
  const categories = useQuery(categoriesQuery)
  const tags = useQuery(tagsQuery)
  const { category, tag, uncategorized } = filters

  return (
    <div role="search" className="flex flex-wrap items-center justify-between gap-3 pt-6 pb-5">
      <div className="flex flex-wrap gap-3">
        <div className="relative">
          <SearchIcon />
          <input
            ref={refs.search}
            type="text"
            enterKeyHint="search"
            autoComplete="off"
            spellCheck={false}
            aria-label="Buscar estabelecimento"
            placeholder="Buscar estabelecimento"
            value={search.text}
            onFocus={search.startVisit}
            onChange={(event) => search.type(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing) search.commit()
            }}
            className="h-10 w-75 rounded-sm border border-input bg-card pr-3.5 pl-10 text-sm outline-none placeholder:text-muted-foreground placeholder:opacity-100 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring"
          />
        </div>
        <NameSelect
          ref={refs.category}
          label="Categoria"
          all="Todas as categorias"
          value={category}
          options={categories}
          onOpenChange={onMenuOpenChange}
          // Nothing has a category and lacks one: together they would hide it all.
          onChange={(name) =>
            change({ category: name, uncategorized: name === null && uncategorized })
          }
        />
        <NameSelect
          ref={refs.tag}
          label="Tag"
          all="Todas as tags"
          value={tag}
          options={tags}
          onOpenChange={onMenuOpenChange}
          isSame={sameTag}
          onChange={(name) => change({ tag: name })}
        />
      </div>
      {pendingCount === 0 && !uncategorized ? (
        <p className="text-sm font-medium text-muted-foreground">Tudo categorizado</p>
      ) : (
        (pendingCount !== undefined || uncategorized) && (
          <Button
            variant="outline"
            aria-pressed={uncategorized}
            onClick={() =>
              change({ uncategorized: !uncategorized, category: uncategorized ? category : null })
            }
            className={cn(
              'border-destructive bg-card px-3.5 text-destructive hover:bg-accent hover:text-destructive',
              uncategorized &&
                'bg-destructive text-primary-foreground hover:bg-destructive/85 hover:text-primary-foreground',
            )}
          >
            {pendingText(
              // The number is the statement's: other filters would make it untrue.
              filters.search === null && category === null && tag === null ? pendingCount : 0,
            )}
          </Button>
        )
      )}
    </div>
  )
}

function pendingText(count = 0): string {
  if (count === 0) return 'Só sem categoria'
  return count === 1 ? 'Só 1 sem categoria' : `Só os ${count} sem categoria`
}

/** A menu of names, which can be any text: "=" tells them from the first option. */
function NameSelect({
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
  options: UseQueryResult<string[]>
  /** Categories must be exact; tags have their own rule. */
  isSame?: (one: string, other: string) => boolean
  onOpenChange: (isOpen: boolean) => void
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
          <span className="block truncate">{chosen ?? all}</span>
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

// Drawn in Paper; lucide's has another shape.
function SearchIcon() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 16 16"
      fill="none"
      strokeWidth="1.5"
      className="pointer-events-none absolute top-3 left-3.75 size-4 stroke-muted-foreground"
    >
      <circle cx="7" cy="7" r="4.5" />
      <path d="M10.5 10.5 14 14" />
    </svg>
  )
}
