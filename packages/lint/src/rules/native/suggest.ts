// Redocly's `getSuggest` (Redocly CLI 2.87.0 `rules/utils.ts`, MIT, see NOTICE): the names within an edit distance of
// three of the value as written, closest first (equal distances keep the names' order); every name for `null`, none
// for a value that is no string.

import { leven } from "../spectral/oas/leven.ts"

const DISTANCE = 4

/** The names a written value may have been meant as. */
export const suggestionsFor = (given: unknown, names: readonly string[]): string[] => {
  if (given === null) return [...names]
  if (typeof given !== "string") return []
  return names
    .map((name) => ({ name, distance: leven(given, name) }))
    .filter(({ distance }) => distance < DISTANCE)
    .sort((a, b) => a.distance - b.distance)
    .map(({ name }) => name)
}
