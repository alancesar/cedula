/**
 * How many payments are in the count above it and not in the total. Outside the
 * flow, so that the count stays where Paper has it: its parent must be `relative`.
 */
export function PaymentsNote({ count }: { count: number }) {
  if (count === 0) return null
  return (
    <p className="absolute top-full left-0 text-sm font-normal whitespace-nowrap text-muted-foreground">
      <span aria-hidden="true">{count} fora do total</span>
      <span className="sr-only">
        {count === 1 ? '1 pagamento, fora do total' : `${count} pagamentos, fora do total`}
      </span>
    </p>
  )
}
