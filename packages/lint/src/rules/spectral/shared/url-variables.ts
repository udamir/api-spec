// URL template helpers of spectral-rulesets' `serverVariables` and `asyncApiChannelParameters`.

import { itemAt } from "../../../core/index.ts"

/** The `{name}` variables of a URL template, in order (repeated names repeat). */
export const parseUrlVariables = (template: string): string[] =>
  (template.match(/{(.+?)}/g) ?? []).map((variable) => variable.slice(1, -1))

const escapeRegexp = (value: string): string => value.replace(/[\\^$*+?.()|[\]{}]/g, "\\$&")

/** Every URL from substituting each variable with each of its values (values URI-encoded), depth first. */
export function* applyUrlVariables(
  url: string,
  variables: readonly (readonly [string, readonly string[]])[],
): Generator<string> {
  const applicable = variables.map(
    ([name, values]) => [new RegExp(escapeRegexp(`{${name}}`), "g"), values.map((value) => encodeURI(value))] as const,
  )
  yield* substitute(url, 0, applicable)
}

function* substitute(
  url: string,
  i: number,
  variables: readonly (readonly [RegExp, readonly string[]])[],
): Generator<string> {
  const [name, values] = itemAt(variables, i)
  for (const value of values) {
    const substituted = url.replace(name, value)
    if (i === variables.length - 1) yield substituted
    else yield* substitute(substituted, i + 1, variables)
  }
}
