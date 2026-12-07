// The member order of a problem in Redocly's `json` output. Redocly builds a problem as `{ ruleId, severity,
// ...report, message, suggest, location }`, so the members follow the object each rule passes to `report`; this table
// gives that order per rule (and per report call where one rule writes several shapes), from Redocly CLI 2.87.0's rule
// code.

import type { Problem } from "./problem.ts"

export type ProblemKey = "message" | "location" | "from" | "reference" | "suggest" | "forceSeverity"

/** `report({ message, location, from?, reference? })`: most rules. */
const DEFAULT: readonly ProblemKey[] = ["message", "location", "from", "reference", "suggest"]

const EXAMPLE_RULES = new Set([
  "no-invalid-media-type-examples",
  "no-invalid-parameter-examples",
  "no-invalid-schema-examples",
])

/** `struct`'s report calls, told apart by their messages. */
const STRUCT: readonly (readonly [RegExp, readonly ProblemKey[]])[] = [
  [/^Property `.*` is not expected here\.$/s, ["message", "suggest", "from", "location"]],
  [/^Expected type `[^`]*` \((?:array|object)\) but got /, ["message", "from", "suggest", "location"]],
  [/^The `.*` list must have at least /s, ["message", "from", "suggest", "location"]],
  [
    /^`.*` (?:can be one of the following only: |".*" is not a valid value\.)/s,
    ["location", "message", "from", "suggest"],
  ],
]

const structOrder = (message: string): readonly ProblemKey[] =>
  STRUCT.find(([pattern]) => pattern.test(message))?.[1] ?? ["message", "from", "location", "suggest"]

const exampleOrder = (message: string): readonly ProblemKey[] =>
  message.startsWith("Example validation errored: ") ? DEFAULT : ["message", "location", "from", "suggest", "reference"]

const SCOPE = /^The ".*" scope is not defined in the ".*" security scheme\.$/s

/** The member order of a problem (after `ruleId` and `severity`). */
export const keyOrder = (problem: Problem): readonly ProblemKey[] => {
  const { ruleId, message } = problem
  if (ruleId === "struct") return structOrder(message)
  if (EXAMPLE_RULES.has(ruleId)) return exampleOrder(message)
  if (ruleId === "no-unresolved-refs") return ["location", "message", "reference", "suggest"]
  if (ruleId.startsWith("rule/")) return ["message", "location", "forceSeverity", "suggest", "reference"]
  if (ruleId === "security-scopes-defined" && SCOPE.test(message))
    return ["message", "location", "suggest", "reference"]
  return DEFAULT
}
