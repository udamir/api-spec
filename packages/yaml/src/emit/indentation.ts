// Indentation strings, kept for the first 1,024 columns (deeper ones are built when needed: a text nested that deep
// is as long as its indentation anyway).

const CACHED = 1024
const PADS: string[] = []

/** `col` spaces. */
export const padAt = (col: number): string => {
  if (col >= CACHED) return " ".repeat(col)
  return (PADS[col] ??= " ".repeat(col))
}
