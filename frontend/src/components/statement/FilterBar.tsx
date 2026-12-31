import type { Ref } from 'react'
import { useQuery } from '@tanstack/react-query'
import { NameSelect } from '@/components/NameSelect'
import { Button } from '@/components/ui/button'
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
  onMerchantRemove,
}: {
  control: StatementFiltersControl
  /** Undefined while the statement is unknown. */
  pendingCount: number | undefined
  refs: FilterBarRefs
  onMenuOpenChange: (isOpen: boolean) => void
  onMerchantRemove: () => void
}) {
  const categories = useQuery(categoriesQuery)
  const tags = useQuery(tagsQuery)
  const { search: searched, merchant, category, tag, uncategorized } = filters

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
              [searched, merchant, category, tag].every((each) => each === null) ? pendingCount : 0,
            )}
          </Button>
        )
      )}
      {/* It only comes from a link: the search is how this page looks for a merchant. */}
      {merchant !== null && (
        <div className="flex basis-full items-center gap-3 text-sm">
          <p className="min-w-0 wrap-anywhere">
            Estabelecimento: <strong className="font-bold">{merchant}</strong>
          </p>
          <Button
            variant="outline"
            size="sm"
            aria-label="Remover filtro de estabelecimento"
            onClick={onMerchantRemove}
            className="border-foreground bg-card"
          >
            Remover
          </Button>
        </div>
      )}
    </div>
  )
}

function pendingText(count = 0): string {
  if (count === 0) return 'Só sem categoria'
  return count === 1 ? 'Só 1 sem categoria' : `Só os ${count} sem categoria`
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
