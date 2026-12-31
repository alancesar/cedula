import { ApiError } from '@/lib/api'
import type { StatementPreview } from '@/lib/statements-api'

/** What the upload of one file and of several have in common. */

/** Same limit and text as the API, which would only refuse after the upload. */
export const maxFileBytes = 5 * 1024 * 1024
export const fileTooLarge = 'O arquivo passa do limite de 5 MB.'
export const fileUnreadable = 'Não foi possível ler o arquivo. Escolha de novo.'

/** What the user can do about a failure. */
export type Recovery = 'retry' | 'choose-file' | 'verify'
export type Failure = { title: string; text: string; recovery: Recovery }

/** Why the preview on screen is not the first one for this file. */
export type Recheck = 'changed' | 'not-imported'

export const recheckText: Record<Recheck, string> = {
  changed: 'A situação mudou desde a prévia. Confira de novo.',
  'not-imported': 'A fatura ainda não foi importada. Confira e tente de novo.',
}

/** An import whose answer was lost: it may have been stored. */
export type LostImport = { month: string; replaced: boolean }

/**
 * Whether a preview shows that the lost import did work: that is why the file is
 * repeated. In another month, it did not: the file was already there.
 */
export function wasStored(preview: StatementPreview, lostImport: LostImport): boolean {
  return (
    preview.situation === 'repeated_file' &&
    preview.current_statement?.month === lostImport.month
  )
}

/** Refusals that only mean the database changed after the preview. */
const conflicts = ['repeated_file', 'month_imported', 'import_conflict']

export function isConflict(error: ApiError): boolean {
  return conflicts.includes(error.code)
}

/** Refusals that the same file will always get. */
const fileRefusals = ['invalid_file', 'file_too_large']

export const refusedFileTitle = 'Este arquivo não pode ser importado'

export const unconfirmed: Failure = {
  title: 'Não deu para confirmar a importação',
  text: 'O aplicativo não respondeu, e a fatura pode ter sido importada ou não. Verifique antes de tentar de novo.',
  recovery: 'verify',
}

export function previewFailure(error: unknown, isVerifying: boolean): Failure {
  if (error instanceof ApiError) {
    if (fileRefusals.includes(error.code)) {
      return { title: refusedFileTitle, text: error.message, recovery: 'choose-file' }
    }
    if (error.code === 'invalid_month') {
      return { title: 'Este mês não serve', text: error.message, recovery: 'choose-file' }
    }
    return {
      title: isVerifying ? unconfirmed.title : 'Não foi possível continuar',
      text: error.message,
      recovery: isVerifying ? 'verify' : 'retry',
    }
  }
  if (isVerifying) return unconfirmed
  return {
    title: 'Não foi possível falar com o aplicativo',
    text: 'Confira se ele está rodando e tente de novo.',
    recovery: 'retry',
  }
}
