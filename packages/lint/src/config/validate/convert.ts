// spectral-core `convertAjvErrors` (validation/errors.ts): one error per instance path (errorMessage first), errors of
// `aliases`/`extends`/`overrides` only when nothing more precise follows, a rule-level error replaced by a deeper one of
// the same rule, runtime errors flattened, codes inferred from the path.

import { itemAt } from "../../core/index.ts"
import { located, RulesetValidationError, type RulesetValidationErrorCode, type SourceContext } from "../errors.ts"
import type { SchemaError } from "./report.ts"

const RULE_INSTANCE_PATH = /^\/rules\/[^/]+/
const GENERIC_INSTANCE_PATH = /^\/(?:aliases|extends|overrides(?:\/\d+\/extends)?)/

const rulesCode = (path: readonly string[]): RulesetValidationErrorCode => {
  if (path.length === 3 && path[2] === "severity") return "invalid-severity"
  if (path.length === 4 && path[2] === "formats") return "invalid-format"
  if (path.length === 4 && path[2] === "given") return "invalid-given-definition"
  return "invalid-rule-definition"
}

const aliasesCode = (path: readonly string[]): RulesetValidationErrorCode => {
  if (path.length === 6 && path[4] === "given") return "invalid-given-definition"
  if (path.length === 6 && path[4] === "formats") return "invalid-format"
  return "invalid-alias-definition"
}

const SECTION_CODES: Readonly<Record<string, (path: string[], keyword: string) => RulesetValidationErrorCode>> = {
  rules: rulesCode,
  parserOptions: () => "invalid-parser-options-definition",
  aliases: aliasesCode,
  extends: () => "invalid-extend-definition",
  overrides: (path, keyword) => (path.length >= 3 ? inferCode(path.slice(2), keyword) : "invalid-override-definition"),
  formats: (path) => (path.length === 1 ? "invalid-ruleset-definition" : "invalid-format"),
}

/** spectral-core `inferErrorCode`. */
function inferCode(path: string[], keyword: string): RulesetValidationErrorCode {
  /* v8 ignore next -- a split instance path has a segment (spectral-core checks for none) */
  if (path.length === 0) return "generic-validation-error"
  if (path.length === 1 && keyword !== "errorMessage") return "invalid-ruleset-definition"
  const section = itemAt(path, 0)
  const code = Object.hasOwn(SECTION_CODES, section) ? SECTION_CODES[section] : undefined
  return code === undefined ? "generic-validation-error" : code(path, keyword)
}

const rank = (error: SchemaError): number => (error.keyword === "errorMessage" ? 0 : 1)

/** Sorted by instance path length, an errorMessage before another error of the same length; one per path. */
const sortedErrors = (errors: readonly SchemaError[]): SchemaError[] =>
  [...errors]
    .map((error, index) => ({ error, index }))
    .sort((a, b) => {
      const diff = a.error.instancePath.length - b.error.instancePath.length
      if (diff !== 0) return diff
      return rank(a.error) - rank(b.error) || a.index - b.index
    })
    .map(({ error }) => error)
    .filter((error, i, all) => i === 0 || all[i - 1]?.instancePath !== error.instancePath)

/** A generic error is dropped when a later error is below it or is not generic. */
const supersededGeneric = (sorted: readonly SchemaError[], i: number, error: SchemaError): boolean => {
  for (const later of sorted.slice(i + 1))
    if (later.instancePath.startsWith(error.instancePath) || !GENERIC_INSTANCE_PATH.test(later.instancePath))
      return true
  return false
}

const filtered = (sorted: readonly SchemaError[]): SchemaError[] => {
  const kept: SchemaError[] = []
  sorted.forEach((error, i) => {
    const previous = kept.at(-1)
    if (GENERIC_INSTANCE_PATH.test(error.instancePath)) {
      if (supersededGeneric(sorted, i, error)) return
    } else if (previous !== undefined) {
      const match = RULE_INSTANCE_PATH.exec(error.instancePath)
      if (match !== null && match[0] !== match.input && match[0] === previous.instancePath) kept.pop()
    }
    kept.push(error)
  })
  return kept
}

/** spectral-core `convertAjvErrors`. */
export const convertErrors = (
  errors: readonly SchemaError[],
  context: SourceContext | undefined,
): RulesetValidationError[] =>
  filtered(sortedErrors(errors)).flatMap((error) => {
    if (error.errors !== undefined) return error.errors.map((inner) => located(inner, context))
    const path = error.instancePath.slice(1).split("/")
    const code = inferCode(path, error.keyword)
    return [located(new RulesetValidationError(code, error.message, path), context)]
  })
