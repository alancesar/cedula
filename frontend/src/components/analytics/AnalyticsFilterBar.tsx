import { X } from 'lucide-react'
import type { Ref } from 'react'
import { MultiPicker } from '@/components/analytics/MultiPicker'
import type { AnalysisOptions } from '@/lib/analysis-api'
import { pendingText } from '@/lib/analysis-text'
import type { PeriodUncategorizedShare } from '@/lib/analytics-api'
import {
  isAnalyticsFiltered,
  toggleFilterValue,
  type AnalyticsFilters,
} from '@/lib/analytics-link'
import { sameTag } from '@/lib/tag-name'
import { cn } from '@/lib/utils'

export type AnalyticsFilterRefs = {
  merchant: Ref<HTMLButtonElement>
  category: Ref<HTMLButtonElement>
  tag: Ref<HTMLButtonElement>
}

export function AnalyticsFilterBar({
  filters,
  options,
  isError,
  uncategorized,
  onChange,
  onClear,
  refs,
  dimmed,
}: {
  filters: AnalyticsFilters
  options: AnalysisOptions | undefined
  isError: boolean
  uncategorized: PeriodUncategorizedShare | undefined
  onChange: (changes: Partial<AnalyticsFilters>) => void
  onClear: () => void
  refs: AnalyticsFilterRefs
  dimmed?: string
}) {
  const isFiltered = isAnalyticsFiltered(filters)
  const pendingCount = uncategorized?.pending_count ?? 0

  function toggleCategory(name: string) {
    const categories = toggleFilterValue(filters.categories, name)
    onChange({
      categories,
      // Choosing a category turns off "Só sem categoria" (same rule as T53).
      uncategorized: categories.length > 0 ? false : filters.uncategorized,
    })
  }

  function toggleUncategorized() {
    const next = !filters.uncategorized
    onChange({
      uncategorized: next,
      categories: next ? [] : filters.categories,
    })
  }

  const uncategorizedLabel =
    !isFiltered && pendingCount > 0
      ? `Só os ${pendingCount} sem categoria`
      : 'Só sem categoria'

  return (
    <div role="search" className="flex flex-col gap-3 pt-6">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <div className="flex flex-wrap items-center gap-3">
          <MultiPicker
            ref={refs.merchant}
            label="Estabelecimentos"
            allLabel="Todos os estabelecimentos"
            pluralLabel="Estabelecimentos"
            selected={filters.merchants}
            options={options?.merchants}
            isError={isError}
            onToggle={(name) =>
              onChange({ merchants: toggleFilterValue(filters.merchants, name) })
            }
          />
          <MultiPicker
            ref={refs.category}
            label="Categorias"
            allLabel="Todas as categorias"
            pluralLabel="Categorias"
            selected={filters.categories}
            options={options?.categories}
            isError={isError}
            onToggle={toggleCategory}
          />
          <MultiPicker
            ref={refs.tag}
            label="Tags"
            allLabel="Todas as tags"
            pluralLabel="Tags"
            selected={filters.tags}
            options={options?.tags}
            isError={isError}
            isSame={sameTag}
            onToggle={(name) =>
              onChange({ tags: toggleFilterValue(filters.tags, name, sameTag) })
            }
          />
          <button
            type="button"
            aria-pressed={filters.uncategorized}
            onClick={toggleUncategorized}
            className={cn(
              'flex h-10 cursor-pointer items-center rounded-sm border px-3.5 text-sm outline-offset-2 outline-ring focus-visible:outline-2',
              filters.uncategorized
                ? 'border-destructive bg-accent font-semibold text-destructive'
                : 'border-input bg-card font-medium text-foreground hover:bg-accent/50',
            )}
          >
            {uncategorizedLabel}
          </button>
        </div>

        <div className="flex items-center gap-4">
          {isFiltered ? (
            <button
              type="button"
              onClick={onClear}
              className="cursor-pointer border-b border-muted-foreground text-sm font-semibold text-muted-foreground outline-offset-4 outline-ring hover:text-foreground focus-visible:outline-2"
            >
              Limpar filtros
            </button>
          ) : (
            uncategorized &&
            uncategorized.pending_count > 0 && (
              <p className={cn('text-sm font-medium', dimmed)}>{pendingText(uncategorized)}</p>
            )
          )}
        </div>
      </div>

      {isFiltered && (
        <ul aria-label="Filtros ativos" className="flex flex-wrap items-center gap-2">
          {filters.merchants.map((name) => (
            <FilterChip
              key={`m:${name}`}
              label={`Estabelecimento: ${name}`}
              onRemove={() =>
                onChange({ merchants: filters.merchants.filter((each) => each !== name) })
              }
            />
          ))}
          {filters.categories.map((name) => (
            <FilterChip
              key={`c:${name}`}
              label={`Categoria: ${name}`}
              onRemove={() =>
                onChange({ categories: filters.categories.filter((each) => each !== name) })
              }
            />
          ))}
          {filters.tags.map((name) => (
            <FilterChip
              key={`t:${name}`}
              label={`Tag: ${name}`}
              onRemove={() =>
                onChange({ tags: filters.tags.filter((each) => !sameTag(each, name)) })
              }
            />
          ))}
          {filters.uncategorized && (
            <FilterChip
              label="Sem categoria"
              onRemove={() => onChange({ uncategorized: false })}
            />
          )}
        </ul>
      )}
    </div>
  )
}

function FilterChip({ label, onRemove }: { label: string; onRemove: () => void }) {
  return (
    <li className="inline-flex h-7.5 items-center gap-1.5 rounded-sm bg-accent px-2.5 text-[14px]/4.5 font-medium text-foreground">
      <span>{label}</span>
      <button
        type="button"
        aria-label={`Remover filtro ${label}`}
        onClick={onRemove}
        className="cursor-pointer rounded-xs p-0.5 text-muted-foreground outline-ring hover:text-foreground focus-visible:outline-2"
      >
        <X aria-hidden="true" className="size-3.5" />
      </button>
    </li>
  )
}
