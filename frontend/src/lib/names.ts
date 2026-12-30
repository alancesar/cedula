// The rules for tag and category names, as in backend/app/names.py. The API has
// the final word.

/** One space between words and none around, like the API stores it. */
export const cleanName = (text: string) => text.trim().split(/\s+/u).join(' ').normalize('NFC')

/** Only case, spacing and Unicode form differ. Accents count. */
export const sameName = (one: string, other: string) =>
  cleanName(one).toLowerCase() === cleanName(other).toLowerCase()
