/**
 * Takes a file from Análise to Upload. Only its key goes in the history entry, so
 * neither reload nor Back and Forward can bring an old file back: the file is in
 * memory, and is released as soon as Upload opens.
 */
let held: { key: string; file: File } | null = null

type HandoverState = { handover: string }

/** Returns the state for the navigation to Upload. */
export function handOver(file: File): HandoverState {
  held = { key: crypto.randomUUID(), file }
  return { handover: held.key }
}

/** The file that this history entry brings, if it was not released yet. */
export function peekFile(state: unknown): File | null {
  const key = (state as Partial<HandoverState> | null)?.handover
  return held !== null && held.key === key ? held.file : null
}

export function releaseFile() {
  held = null
}
