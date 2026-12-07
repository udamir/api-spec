// Spectral's `pattern`: a string must match `match` and must not match `notMatch` (`/source/flags` or a source).

import { itemAt, type FunctionResult } from "../../../core/index.ts"
import { checked, defineFunction, PATH_INDEPENDENT } from "../define/define.ts"
import { printValue } from "../print.ts"
import { OPTION_SCHEMAS } from "./option-schemas.ts"

/** A pattern option: a string, or a RegExp passed by a JavaScript ruleset. */
type Pattern = string | RegExp

interface Options {
  readonly match?: Pattern
  readonly notMatch?: Pattern
}

const REGEXP_PATTERN = /^\/(.+)\/([a-z]*)$/

/** Spectral's `createRegex`: `/source/flags` or a plain source; a RegExp is read through its text. */
const createRegex = (pattern: Pattern | undefined): RegExp => {
  const parts = REGEXP_PATTERN.exec(String(pattern))
  return parts === null ? new RegExp(pattern ?? "") : new RegExp(itemAt(parts, 1), itemAt(parts, 2))
}

const cache = new Map<Pattern | undefined, RegExp>()

/** Spectral's module-wide cache; `lastIndex` is reset because `g` and `y` flags are honoured. */
export const patternRegExp = (pattern: Pattern | undefined): RegExp => {
  const known = cache.get(pattern)
  if (known !== undefined) {
    known.lastIndex = 0
    return known
  }
  const regex = createRegex(pattern)
  cache.set(pattern, regex)
  return regex
}

export const pattern = defineFunction(
  {
    name: "pattern",
    memoKey: PATH_INDEPENDENT,
    input: checked<string>({ type: "string" }),
    options: checked<Options>(OPTION_SCHEMAS.pattern),
  },
  (input, options) => {
    const results: FunctionResult[] = []
    if ("match" in options && !patternRegExp(options.match).test(input))
      results.push({ message: `#{{print("value")}} must match the pattern ${printValue(options.match)}` })
    if ("notMatch" in options && patternRegExp(options.notMatch).test(input))
      results.push({ message: `#{{print("value")}} must not match the pattern ${printValue(options.notMatch)}` })
    return results.length === 0 ? undefined : results
  },
)
