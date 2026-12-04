// `no-ambiguous-paths` (productized from the design 13 PoC): two path keys with the same number of segments and path
// variables that every request could match both of, segment by segment (a variable matches any segment). Reported at
// the later key. Redocly's behaviour under both profiles (chapter 15: `behaviour: redocly`). Redocly 2.87.0
// `rules/oas3/no-ambiguous-paths.ts` (MIT, see NOTICE).

import { quote } from "../messages.ts"
import { implementation, isRedocly, keysOf } from "./support.ts"
import type { NativeRuleRequest, RuleBody } from "./types.ts"

interface ParsedPath {
  readonly path: string
  readonly segments: readonly string[]
  readonly variables: readonly boolean[]
}

const parse = (path: string): ParsedPath => {
  const segments = path.split("/")
  return { path, segments, variables: segments.map((segment) => /^{.+?}$/.test(segment)) }
}

/** Redocly's grouping: segment count and variable count. */
const groupOf = ({ segments, variables }: ParsedPath): string =>
  `${String(segments.length)}:${String(variables.filter(Boolean).length)}`

const ambiguous = (a: ParsedPath, b: ParsedPath): boolean =>
  a.segments.every((segment, i) => a.variables[i] === true || b.variables[i] === true || segment === b.segments[i])

const message = (request: NativeRuleRequest, other: string, key: string): string =>
  isRedocly(request)
    ? `Paths should resolve unambiguously. Found two ambiguous paths: \`${other}\` and \`${key}\`.`
    : `Path ${quote(key)} is ambiguous with path ${quote(other)}`

const body = (request: NativeRuleRequest): RuleBody => ({
  on: ["oas:Paths"],
  check: (node, context) => {
    const groups = new Map<string, ParsedPath[]>()
    for (const key of keysOf(node.value)) {
      const parsed = parse(key)
      const group = groups.get(groupOf(parsed)) ?? []
      groups.set(groupOf(parsed), group)
      const other = group.find((path) => ambiguous(path, parsed))
      if (other !== undefined)
        context.report({
          message: message(request, other.path, key),
          path: [key],
          onKey: true,
        })
      group.push(parsed)
    }
  },
})

export const AMBIGUOUS_PATH_RULES = {
  "no-ambiguous-paths": implementation("no-ambiguous-paths", "no-ambiguous-paths", body),
}
