import { expect, test } from 'vitest'
import { engravedWidth } from './engraved-width'

// Widths Chromium gives these totals at 132 px, with the real font and kerning.
test.each([
  ['0,00', 303.094],
  ['−86,10', 416.781],
  ['9.999,99', 571.766],
  ['12.345,67', 614.11],
  ['111.111,11', 625.844],
  ['88.888,88', 645.078],
  ['888.888,88', 726.156],
  ['999.999,99', 736.5],
  ['−999.999,99', 793.531],
])('a largura de %s cobre a medida no navegador, sem folga demais', (amount, measured) => {
  const width = engravedWidth(amount, -0.035) * 132

  expect(width).toBeGreaterThanOrEqual(measured)
  expect(width).toBeLessThan(measured * 1.01)
})

test('recusa um caractere sem largura conhecida', () => {
  expect(() => engravedWidth('R$ 1', 0)).toThrow(RangeError)
})
