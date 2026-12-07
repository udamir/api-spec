// leven 3: the Levenshtein distance (oasDocumentSchema's enum suggestion).

import { itemAt } from "../../../core/index.ts"

/** Edit distance between `a` and `b` (insertions, deletions, substitutions of UTF-16 code units). */
export const leven = (a: string, b: string): number => {
  let previous = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    const current = [i]
    for (let j = 1; j <= b.length; j++) {
      const cost = a.charCodeAt(i - 1) === b.charCodeAt(j - 1) ? 0 : 1
      current.push(Math.min(itemAt(previous, j) + 1, itemAt(current, j - 1) + 1, itemAt(previous, j - 1) + cost))
    }
    previous = current
  }
  return itemAt(previous, b.length)
}
