/**
 * Takes files from Análise to Upload. Only their key goes in the history entry, so
 * neither reload nor Back and Forward can bring old files back: they are in memory,
 * and are released as soon as Upload opens.
 */
let held: { key: string; files: File[] } | null = null

type HandoverState = { handover: string }

/** Returns the state for the navigation to Upload. */
export function handOver(files: File[]): HandoverState {
  held = { key: crypto.randomUUID(), files }
  return { handover: held.key }
}

/** The files that this history entry brings, if they were not released yet. */
export function peekFiles(state: unknown): File[] {
  const key = (state as Partial<HandoverState> | null)?.handover
  return held !== null && held.key === key ? held.files : []
}

export function releaseFiles() {
  held = null
}
