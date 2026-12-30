export type UploadLinkRule = 'always' | 'never' | 'with-statements'

/**
 * Whether the header offers "Enviar fatura". `hasStatements` is undefined while
 * nobody knows the answer: the link stays, so that Upload is always reachable.
 */
export function showsUploadLink(
  rule: UploadLinkRule,
  hasStatements: boolean | undefined,
): boolean {
  if (rule === 'never') return false
  if (rule === 'with-statements') return hasStatements !== false
  return true
}
