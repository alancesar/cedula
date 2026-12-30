import { expect, test } from 'vitest'
import { formatAmount } from './money'

test.each([
  [0, '0,00'],
  [-0, '0,00'],
  [1, '0,01'],
  [-1, '−0,01'],
  [99, '0,99'],
  [100, '1,00'],
  [-8610, '−86,10'],
  [99999, '999,99'],
  [100000, '1.000,00'],
  [1234567, '12.345,67'],
  [99999999, '999.999,99'],
  [-99999999, '−999.999,99'],
  [100000000, '1.000.000,00'],
  [Number.MAX_SAFE_INTEGER, '90.071.992.547.409,91'],
])('%d centavos são %s', (cents, text) => {
  expect(formatAmount(cents)).toBe(text)
})

test.each([1.5, 0.1 + 0.2, NaN, Infinity, -Infinity, Number.MAX_SAFE_INTEGER + 1])(
  'recusa %d em vez de arredondar',
  (cents) => {
    expect(() => formatAmount(cents)).toThrow(RangeError)
  },
)
