import { categoryColorMap } from '@/components/analytics/chart-palette'
import { EngravedBar } from '@/components/cedula/EngravedBar'
import { columnText, percentText } from '@/lib/analysis-text'
import type { PeriodAnalytics } from '@/lib/analytics-api'
import { formatAmount } from '@/lib/money'
import { transactionsText } from '@/lib/statement-text'
import { sameTag } from '@/lib/tag-name'
import { cn } from '@/lib/utils'

export function PeriodDistribution({
  analytics,
  selectedCategories,
  selectedTags,
  uncategorizedOnly,
  onToggleCategory,
  onToggleTag,
  onToggleUncategorized,
}: {
  analytics: PeriodAnalytics
  selectedCategories: string[]
  selectedTags: string[]
  uncategorizedOnly: boolean
  onToggleCategory: (name: string) => void
  onToggleTag: (name: string) => void
  onToggleUncategorized: () => void
}) {
  const colorMap = categoryColorMap(analytics.category_evolution.series)
  const importedCount = analytics.period?.imported_months.length ?? 0
  const showAverage = importedCount >= 2

  const categoryRows = [
    ...analytics.categories.map((each) => ({
      ...each,
      key: `=${each.name}`,
      tone: 'default' as const,
      color: colorMap.get(each.name),
      kind: 'category' as const,
    })),
    ...(analytics.uncategorized.transaction_count > 0
      ? [
          {
            ...analytics.uncategorized,
            key: 'uncategorized',
            name: 'Sem categoria',
            tone: 'destructive' as const,
            color: undefined,
            kind: 'uncategorized' as const,
          },
        ]
      : []),
    ...(analytics.adjustments
      ? [
          {
            ...analytics.adjustments,
            key: 'adjustments',
            tone: 'muted' as const,
            color: undefined,
            kind: 'adjustments' as const,
          },
        ]
      : []),
  ]
  const maxCategory = Math.max(1, ...categoryRows.map((row) => Math.abs(row.total_cents)))
  const maxTag = Math.max(1, ...analytics.tags.map((tag) => Math.abs(tag.total_cents)))

  return (
    <div className="flex flex-wrap justify-between gap-x-12 gap-y-11">
      <section className="flex max-w-188 min-w-0 flex-[1_1_36rem] flex-col gap-4.5">
        <div className="flex items-baseline justify-between gap-4">
          <div className="flex items-baseline gap-2">
            <h2 id="por-categoria" className="font-display text-2xl font-extrabold">
              Por categoria
            </h2>
            <span className="text-sm text-muted-foreground">em R$</span>
          </div>
          {showAverage && (
            <p className="text-[14px]/4.5 font-medium text-muted-foreground">média/mês · total</p>
          )}
        </div>

        <ul
          aria-labelledby="por-categoria"
          className={cn(
            'grid',
            showAverage
              ? 'grid-cols-[188px_minmax(0,1fr)_minmax(48px,max-content)_minmax(96px,max-content)_minmax(118px,max-content)]'
              : 'grid-cols-[188px_minmax(0,1fr)_minmax(48px,max-content)_minmax(118px,max-content)]',
          )}
        >
          {categoryRows.map((row) => {
            const share = percentText(row.percent, row.total_cents)
            const amount = formatAmount(row.total_cents)
            const isSelected =
              row.kind === 'uncategorized'
                ? uncategorizedOnly
                : selectedCategories.includes(row.name)
            return (
              <li
                key={row.key}
                className={cn(
                  showAverage ? 'col-span-5' : 'col-span-4',
                  'grid min-h-9.5 grid-cols-subgrid items-center rounded-sm',
                  isSelected && 'bg-accent/70',
                )}
              >
                <button
                  type="button"
                  onClick={() =>
                    row.kind === 'uncategorized'
                      ? onToggleUncategorized()
                      : onToggleCategory(row.name)
                  }
                  className={cn(
                    'cursor-pointer py-1 pr-3 text-left font-medium wrap-anywhere outline-offset-2 outline-ring hover:underline focus-visible:outline-2',
                    row.tone === 'destructive' && 'text-destructive',
                  )}
                >
                  {row.name}
                  <span className="sr-only">
                    , {share.spoken}
                    {row.percent !== null && ' do total'}, R$ {amount}
                  </span>
                </button>
                <div className="mr-2.5 flex">
                  <EngravedBar
                    cents={row.total_cents}
                    maxCents={maxCategory}
                    length="fluid"
                    thickness={20}
                    direction="row"
                    tone={row.total_cents < 0 ? 'muted' : row.tone}
                    color={row.total_cents < 0 ? undefined : row.color}
                  />
                </div>
                <p aria-hidden="true" className="text-right text-sm whitespace-nowrap text-muted-foreground">
                  {share.shown}
                </p>
                {showAverage && (
                  <p aria-hidden="true" className="pl-3 text-right text-sm whitespace-nowrap text-muted-foreground">
                    {row.average_cents === null ? '—' : `${columnText(row.average_cents)}/mês`}
                  </p>
                )}
                <p aria-hidden="true" className="pl-4 text-right font-bold whitespace-nowrap">
                  {amount}
                </p>
              </li>
            )
          })}
        </ul>
      </section>

      <section className="flex w-128 max-w-full shrink-0 flex-col gap-3.5">
        <div className="flex flex-col gap-1.5">
          <div className="flex items-baseline gap-2">
            <h2 id="por-tag" className="font-display text-2xl font-extrabold">
              Por tag
            </h2>
            <span className="text-sm text-muted-foreground">em R$</span>
          </div>
          <p className="text-[14px]/5 text-muted-foreground">
            Um lançamento pode ter mais de uma tag; os valores não se somam ao total.
          </p>
        </div>

        {analytics.tags.length > 0 ? (
          <ul
            aria-labelledby="por-tag"
            className="grid grid-cols-[148px_minmax(0,1fr)_minmax(48px,max-content)_minmax(112px,max-content)]"
          >
            {analytics.tags.map((tag) => {
              const share = percentText(tag.percent, tag.total_cents)
              const amount = formatAmount(tag.total_cents)
              const isSelected = selectedTags.some((each) => sameTag(each, tag.name))
              return (
                <li
                  key={tag.name}
                  className={cn(
                    'col-span-4 grid min-h-10.5 grid-cols-subgrid items-center rounded-sm',
                    isSelected && 'bg-accent/70',
                  )}
                >
                  <div className="pr-2">
                    <button
                      type="button"
                      onClick={() => onToggleTag(tag.name)}
                      className={cn(
                        'max-w-full cursor-pointer truncate rounded-sm px-2.5 py-0.75 text-[14px]/4.5 font-medium outline-offset-2 outline-ring focus-visible:outline-2',
                        isSelected
                          ? 'bg-primary text-primary-foreground'
                          : 'bg-accent text-foreground hover:bg-accent/80',
                      )}
                    >
                      {tag.name}
                      <span className="sr-only">
                        , {transactionsText(tag.transaction_count)}, {share.spoken}, R$ {amount}
                      </span>
                    </button>
                  </div>
                  <div className="mr-2.5 flex">
                    <EngravedBar
                      cents={tag.total_cents}
                      maxCents={maxTag}
                      length="fluid"
                      thickness={18}
                      direction="row"
                      tone={tag.total_cents < 0 ? 'muted' : 'default'}
                      color={tag.total_cents < 0 ? undefined : 'var(--color-chart-2)'}
                    />
                  </div>
                  <p aria-hidden="true" className="text-right text-sm whitespace-nowrap text-muted-foreground">
                    {share.shown}
                  </p>
                  <p aria-hidden="true" className="pl-4 text-right font-bold whitespace-nowrap">
                    {amount}
                  </p>
                </li>
              )
            })}
          </ul>
        ) : (
          <p className="py-3 text-sm text-muted-foreground">Nenhuma tag usada neste período.</p>
        )}

        {analytics.untagged.transaction_count > 0 && (
          <div className="flex items-center justify-between border-t border-border pt-3 text-sm text-muted-foreground">
            <span>
              Sem tag · {transactionsText(analytics.untagged.transaction_count)}
              {analytics.untagged.percent !== null &&
                ` (${percentText(analytics.untagged.percent, analytics.untagged.total_cents).shown})`}
            </span>
            <span className="font-semibold">{formatAmount(analytics.untagged.total_cents)}</span>
          </div>
        )}
      </section>
    </div>
  )
}
