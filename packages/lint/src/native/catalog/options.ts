// Options of native rules are declared and checked in one place. A rule declares each option's name, type, default
// and allowed values (`explain` and the rule pages read them); the registry checks the declarations once, and a
// configuration's options are checked against them when a preset rule is configured. An option the rule does not
// declare, a value of another type, or a value outside the allowed ones is a configuration error (`ruleset-invalid`)
// worded `"<rule>" options: <problem>`.

import { AspecLintError, isPlainObject, type Options } from "../../core/index.ts"
import type { OptionDeclaration, OptionDeclarations, OptionType } from "./types.ts"

/** The type a value of an option must have, after its default; undefined when any value goes (`null`). */
const typeOf = (value: unknown): string | undefined => {
  if (value === null || value === undefined) return undefined
  if (Array.isArray(value)) return "an array"
  return isPlainObject(value) ? "an object" : `a ${typeof value}`
}

const invalid = (id: string, message: string): AspecLintError =>
  new AspecLintError("ruleset-invalid", `"${id}" options: ${message}`)

/** Throws `ruleset-invalid` for an option that `defaults` does not declare. */
export const checkNames = (id: string, defaults: Options, given: Options): void => {
  for (const name of Object.keys(given))
    if (!Object.hasOwn(defaults, name)) throw invalid(id, `"${name}" is not an option of this rule`)
}

/** Throws `ruleset-invalid` for a declared option given a value of another type than its default. */
export const checkTypes = (id: string, defaults: Options, given: Options): void => {
  for (const [name, value] of Object.entries(given)) {
    const expected = Object.hasOwn(defaults, name) ? typeOf(defaults[name]) : undefined
    if (expected !== undefined && typeOf(value) !== expected) throw invalid(id, `"${name}" must be ${expected}`)
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Declarations
// ---------------------------------------------------------------------------------------------------------------

const TYPE_NAMES: Readonly<Record<OptionType, string>> = {
  boolean: "a boolean",
  string: "a string",
  number: "a number",
  integer: "an integer",
  "string-list": "an array of strings",
}

const isStringList = (value: unknown): value is readonly string[] =>
  Array.isArray(value) && value.every((item) => typeof item === "string")

const HAS_TYPE: Readonly<Record<OptionType, (value: unknown) => boolean>> = {
  boolean: (value) => typeof value === "boolean",
  string: (value) => typeof value === "string",
  number: (value) => typeof value === "number" && Number.isFinite(value),
  integer: (value) => Number.isInteger(value),
  "string-list": isStringList,
}

/** The first value of a string or string-list option outside the allowed ones. */
const disallowed = (values: readonly string[], value: unknown): string | undefined => {
  const items = typeof value === "string" ? [value] : isStringList(value) ? value : []
  return items.find((item) => !values.includes(item))
}

/** What is wrong with a value of a declared option; undefined when it is valid. */
const valueProblem = (name: string, declaration: OptionDeclaration, value: unknown): string | undefined => {
  if (!HAS_TYPE[declaration.type](value)) return `"${name}" must be ${TYPE_NAMES[declaration.type]}`
  const { values } = declaration
  const outside = values === undefined ? undefined : disallowed(values, value)
  if (values === undefined || outside === undefined) return undefined
  return `"${name}" does not allow ${JSON.stringify(outside)}; allowed: ${values.map((item) => JSON.stringify(item)).join(", ")}`
}

const CAMEL_NAME = /^[a-z][a-zA-Z0-9]*$/

/** What is wrong with one declaration (the registry reports these). */
const declarationProblems = (name: string, declaration: OptionDeclaration): string[] => {
  const problems: string[] = []
  if (!CAMEL_NAME.test(name)) problems.push(`option "${name}" is not camelCase`)
  if (declaration.summary.trim() === "") problems.push(`option "${name}" has no summary`)
  if (declaration.type === "boolean" && declaration.default !== false)
    problems.push(`boolean option "${name}" does not default to false`)
  const problem = valueProblem(name, declaration, declaration.default)
  if (problem !== undefined) problems.push(`the default of ${problem}`)
  if (declaration.values !== undefined && declaration.type !== "string" && declaration.type !== "string-list")
    problems.push(`option "${name}" lists values but is not a string or string-list option`)
  return problems
}

/** Every problem of a rule's option declarations. */
export const checkDeclarations = (declarations: OptionDeclarations | undefined): string[] =>
  Object.entries(declarations ?? {}).flatMap(([name, declaration]) => declarationProblems(name, declaration))

/** The declared defaults as the rule's options. */
export const defaultsOf = (declarations: OptionDeclarations | undefined): Options =>
  Object.fromEntries(Object.entries(declarations ?? {}).map(([name, declaration]) => [name, declaration.default]))

/**
 * The rule's options: the declared defaults with the given options over them. Throws `ruleset-invalid` for an option
 * the rule does not declare or a value its declaration does not allow.
 */
export const resolveOptions = (id: string, declarations: OptionDeclarations | undefined, given: unknown): Options => {
  if (given === undefined) return defaultsOf(declarations)
  if (!isPlainObject(given)) throw invalid(id, "must be an object")
  const declared = declarations ?? {}
  for (const [name, value] of Object.entries(given)) {
    const declaration = Object.hasOwn(declared, name) ? declared[name] : undefined
    if (declaration === undefined) throw invalid(id, `"${name}" is not an option of this rule`)
    const problem = valueProblem(name, declaration, value)
    if (problem !== undefined) throw invalid(id, problem)
  }
  return { ...defaultsOf(declarations), ...given }
}
