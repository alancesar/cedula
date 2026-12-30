/**
 * Advance widths of Bodoni Moda at weight 900, in em, measured in Chromium and
 * rounded up. They let CSS shrink a long total before it reaches the rosette.
 * Kerning only brings characters closer, so the sum never falls short. Measure
 * them again if the font or its weight changes.
 */
const advances: Record<string, number> = {
  '0': 0.7,
  '1': 0.555,
  '2': 0.65,
  '3': 0.621,
  '4': 0.685,
  '5': 0.57,
  '6': 0.66,
  '7': 0.575,
  '8': 0.65,
  '9': 0.66,
  '.': 0.32,
  ',': 0.339,
  '−': 0.468,
}

/** Width of an amount in em, with the letter spacing it is set in. */
export function engravedWidth(amount: string, letterSpacing: number): number {
  let width = 0
  for (const character of amount) {
    const advance = advances[character]
    if (advance === undefined) {
      throw new RangeError(`Caractere sem largura conhecida: ${character}`)
    }
    width += advance + letterSpacing
  }
  return width
}
