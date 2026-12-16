// Test helpers of the native catalog, for every format folder's tests:
//
// - `lintWith(rule, text, { family, options })` lints one document with one rule (a spec, or an id of the catalog) and
//   gives every result as `{ code, message, path, severity }`, sorted.
// - `checkExamples(spec)` checks that the spec has an invalid and a valid example, that each behaves as it says, and
//   that every message the rule reports on them follows the style guide; it returns the problems (empty: all good).

import { expect } from "vite-plus/test"
import type { Family, Options } from "../../../src/core/index.ts"
import { codePointCompare } from "../../../src/core/index.ts"
import { createLinter } from "../../../src/index.ts"
import { loadProtoModule, memoryProtoIO } from "../../../src/parse/index.ts"
import { asLoaded } from "../../../src/linter/builtin.ts"
import { messageStyleProblems } from "../../../src/native/catalog/messages.ts"
import {
  compilePreset,
  loadNativeCatalog,
  type NativeRuleSpec,
  type PresetRule,
  type RuleExample,
} from "../../../src/native/index.ts"

/** One result as a format test compares it. */
export interface ResultLine {
  readonly code: string
  readonly message: string
  readonly path: string
  readonly severity: number
}

export interface LintWithOptions {
  /** The family of the document (default: the rule's first family); picks the spec of an id with several. */
  readonly family?: Family
  /** The rule's options (default: its declared defaults). */
  readonly options?: Options
  /**
   * The document's file name (default `schema.graphql`, `api.proto`, else `api.json` or `api.yaml` by its text); a
   * protobuf file is linted as the only file of a module rooted at its first directory (`pets/v1/pets.proto`).
   */
  readonly file?: string
}

/** The file name a document of a family is linted as: its extension selects the parser. */
const sourceOf = (family: Family, text: string): string => {
  if (family === "graphapi") return "schema.graphql"
  if (family === "protoapi") return "api.proto"
  return text.trimStart().startsWith("{") ? "api.json" : "api.yaml"
}

/** A `.proto` file as the only file of a module in memory. */
const protoDocument = async (file: string, text: string) => {
  const path = `/ws/${file}`
  const module = { directory: "/ws", roots: ["/ws"], files: [path], importPaths: [] }
  return loadProtoModule(module, { io: memoryProtoIO({ [path]: text }) })
}

const specOf = async (rule: string | NativeRuleSpec, family: Family | undefined): Promise<NativeRuleSpec> => {
  if (typeof rule !== "string") return rule
  const specs = (await loadNativeCatalog()).byId(rule)
  const spec = specs.find((item) => family === undefined || item.families.includes(family))
  if (spec === undefined) throw new Error(`no native rule "${rule}"${family === undefined ? "" : ` for ${family}`}`)
  return spec
}

const compare = (a: ResultLine, b: ResultLine): number =>
  codePointCompare(a.path, b.path) || codePointCompare(a.code, b.code) || codePointCompare(a.message, b.message)

/** Lints the document with the one rule; every result of the run (parser problems included), sorted. */
export const lintWith = async (
  rule: string | NativeRuleSpec,
  text: string,
  options: LintWithOptions = {},
): Promise<ResultLine[]> => {
  const spec = await specOf(rule, options.family)
  const preset = compilePreset({ specs: [spec], byId: () => [spec] }, spec.pack === undefined ? "all" : spec.pack)
  const compiled = preset.rules[spec.id] as PresetRule
  const configured = options.options === undefined ? compiled : compiled.withOptions(options.options)
  const ruleset = { ...preset, rules: { [spec.id]: configured } }
  const family = options.family ?? spec.families[0] ?? "openapi"
  const file = options.file ?? sourceOf(family, text)
  const linter = createLinter({ ruleset: asLoaded(ruleset) })
  const results = await (family === "protoapi"
    ? linter.lint({ document: await protoDocument(file, text) })
    : linter.lint({ text, source: file }))
  return results
    .map((result) => ({
      code: result.code,
      message: result.message,
      path: result.path.join("."),
      severity: result.severity,
    }))
    .sort(compare)
}

const exampleProblems = async (spec: NativeRuleSpec, example: RuleExample, index: number): Promise<string[]> => {
  const where = `example ${index} (${example.kind})`
  const results = (
    await lintWith(spec, example.document, {
      ...(example.family === undefined ? {} : { family: example.family }),
      ...(example.options === undefined ? {} : { options: example.options }),
    })
  ).filter((result) => result.code === spec.id)
  const problems: string[] = []
  if (example.kind === "valid" && results.length > 0)
    problems.push(`${where} reports: ${results.map((result) => result.message).join(" | ")}`)
  if (example.kind === "invalid" && results.length === 0) problems.push(`${where} reports nothing`)
  const messages = results.map((result) => result.message)
  if (example.messages !== undefined && JSON.stringify(messages) !== JSON.stringify(example.messages))
    problems.push(`${where} reports ${JSON.stringify(messages)}, not ${JSON.stringify(example.messages)}`)
  for (const message of messages)
    for (const problem of messageStyleProblems(message)) problems.push(`${where}: message "${message}" ${problem}`)
  return problems
}

/** Every problem of the spec's examples: missing kinds, examples that do not behave as stated, message style. */
export const checkExamples = async (spec: NativeRuleSpec): Promise<string[]> => {
  const problems: string[] = []
  for (const kind of ["invalid", "valid"] as const)
    if (!spec.examples.some((example) => example.kind === kind)) problems.push(`has no ${kind} example`)
  for (const [index, example] of spec.examples.entries())
    problems.push(...(await exampleProblems(spec, example, index)))
  return problems
}

/** Asserts that the spec's examples are complete and behave as stated (`checkExamples` finds no problem). */
export const expectExamples = async (spec: NativeRuleSpec): Promise<void> => {
  expect(await checkExamples(spec)).toEqual([])
}
