/**
 * Integer cents as Brazilian text, without the currency: "−1.234,56". It works
 * on the digits, never on a fraction, so nothing is ever rounded.
 */
export function formatAmount(cents: number): string {
  if (!Number.isSafeInteger(cents)) {
    throw new RangeError(`Valor em centavos inválido: ${cents}`)
  }
  const digits = String(Math.abs(cents)).padStart(3, '0')
  const units = digits.slice(0, -2).replace(/\B(?=(\d{3})+$)/g, '.')
  return `${cents < 0 ? '−' : ''}${units},${digits.slice(-2)}`
}
