import type { MerchantTotal } from '@/lib/analysis-api'
import { purchasesText } from '@/lib/analysis-text'
import { formatAmount } from '@/lib/money'

export function TopMerchants({
  merchants,
  labelledBy,
}: {
  merchants: MerchantTotal[]
  labelledBy: string
}) {
  return (
    <ul aria-labelledby={labelledBy} className="divide-y divide-border">
      {merchants.map((merchant) => (
        <li key={merchant.name} className="flex min-h-11 items-center">
          <p className="w-54 py-1.5 pr-3 font-medium wrap-anywhere">
            {merchant.name}
            <span className="sr-only">
              , {purchasesText(merchant)}, R$ {formatAmount(merchant.total_cents)}
            </span>
          </p>
          <p aria-hidden="true" className="w-32.5 text-sm/6 text-muted-foreground">
            {purchasesText(merchant)}
          </p>
          <p aria-hidden="true" className="flex-1 text-right font-bold whitespace-nowrap">
            {formatAmount(merchant.total_cents)}
          </p>
        </li>
      ))}
    </ul>
  )
}
