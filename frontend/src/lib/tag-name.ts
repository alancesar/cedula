/** One space between words and none around, like the API stores it. */
export const cleanTag = (text: string) => text.trim().split(/\s+/u).join(' ').normalize('NFC')

/** The API's rule for tags: only case, spacing and Unicode form differ. Accents count. */
export const sameTag = (one: string, other: string) =>
  cleanTag(one).toLowerCase() === cleanTag(other).toLowerCase()
