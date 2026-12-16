// The notes a result wording may add to a grouped error text (`wording.notes`): an array item's `"N" property` named
// `Item at index N`, and a pointer to the other errors after a `oneOf`/`anyOf` that no branch matched.

import type { ValidationError } from "../core/types.ts"

const INDEX = /^\d+$/

/** An array item's `"N" property` becomes `Item at index N`. */
export const describeArrayItem = (message: string, errorPath: string): string => {
  const index = errorPath.slice(errorPath.lastIndexOf("/") + 1)
  if (!INDEX.test(index)) return message
  const typePrefix = `"${index}" property type`
  if (message.startsWith(typePrefix)) return `Item at index ${index}${message.slice(typePrefix.length)}`
  const prefix = `"${index}" property`
  return message.startsWith(prefix) ? `Item at index ${index}${message.slice(prefix.length)}` : message
}

/** instancePath → keyword of `oneOf`/`anyOf` errors where no branch matched. */
export const unmatchedCombinators = (errors: readonly ValidationError[]): Map<string, string> => {
  const unmatched = new Map<string, string>()
  for (const { keyword, instancePath, params } of errors)
    if ((keyword === "oneOf" || keyword === "anyOf") && !Array.isArray(params["passingSchemas"]))
      unmatched.set(instancePath, keyword)
  return unmatched
}

/** The note after an unmatched `oneOf`/`anyOf`. */
export const describeCombinator = (message: string, keyword: string | undefined): string =>
  keyword !== undefined && message.endsWith(` in ${keyword}`)
    ? `${message}. None of the schemas matched, see the other errors reported for this value`
    : message
