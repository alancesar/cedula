import { EngravedBar } from '@/components/cedula/EngravedBar'
import type { Analysis } from '@/lib/analysis-api'
import { percentText } from '@/lib/analysis-text'
import { formatAmount } from '@/lib/money'
import { cn } from '@/lib/utils'

/**
 * A row for each category, then what has none, then Ajustes. The bars give way when
 * the page is narrow; the names wrap, and the numbers are always whole.
 */
export function CategoryBars({
  analysis: { categories, uncategorized, adjustments },
  labelledBy,
}: {
  analysis: Analysis
  labelledBy: string
}) {
  const rows = [
    ...categories.map((each) => ({
      ...each,
      key: `=${each.name}`,
      tone: 'default' as const,
    })),
    ...(uncategorized.transaction_count > 0
      ? [
          {
            ...uncategorized,
            key: 'uncategorized',
            name: 'Sem categoria',
            tone: 'destructive' as const,
          },
        ]
      : []),
    ...(adjustments ? [{ ...adjustments, key: 'adjustments', tone: 'muted' as const }] : []),
  ]
  const maxCents = Math.max(...rows.map((row) => Math.abs(row.total_cents)))

  return (
    <ul
      aria-labelledby={labelledBy}
      className="grid grid-cols-[188px_minmax(0,1fr)_minmax(52px,max-content)_minmax(130px,max-content)]"
    >
      {rows.map(({ key, name, total_cents, percent, tone }) => {
        const share = percentText(percent, total_cents)
        const amount = formatAmount(total_cents)
        return (
          <li key={key} className="col-span-4 grid min-h-9.5 grid-cols-subgrid items-center">
            <p
              className={cn(
                'py-1 pr-3 font-medium wrap-anywhere',
                // Whatever its total, it is still something to do.
                tone === 'destructive' && 'text-destructive',
              )}
            >
              {name}
              <span className="sr-only">
                , {share.spoken}
                {percent !== null && ' do total'}, R$ {amount}
              </span>
            </p>
            <div className="mr-2.5 flex">
              <EngravedBar
                cents={total_cents}
                maxCents={maxCents}
                length="fluid"
                thickness={20}
                direction="row"
                // Below zero it is money back, like Ajustes: it must not read as spending.
                tone={total_cents < 0 ? 'muted' : tone}
              />
            </div>
            <p aria-hidden="true" className="text-right whitespace-nowrap text-muted-foreground">
              {share.shown}
            </p>
            <p aria-hidden="true" className="pl-4 text-right font-bold whitespace-nowrap">
              {amount}
            </p>
          </li>
        )
      })}
    </ul>
  )
}
