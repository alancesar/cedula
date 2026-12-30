/** Without case and accents, so that "saude" finds "Saúde". */
export const fold = (text: string) =>
  text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().trim().split(/\s+/u).join(' ')

/** The names that have the text, first the ones that start with it. */
export function findNames(names: string[], text: string): string[] {
  const wanted = fold(text)
  const found = names.filter((name) => fold(name).includes(wanted))
  const starts = (name: string) => fold(name).startsWith(wanted)
  return [...found.filter(starts), ...found.filter((name) => !starts(name))]
}
