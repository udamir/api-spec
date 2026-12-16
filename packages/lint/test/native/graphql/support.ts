// Helpers of the GraphQL rule tests: a schema view of SDL text, a context that records reports, and the linter's
// results with their ranges.

import type { Range, Report, RuleContext } from "../../../src/core/index.ts"
import { createLinter } from "../../../src/index.ts"
import { asLoaded } from "../../../src/linter/builtin.ts"
import { compilePreset, type NativeRuleSpec, type PresetRule } from "../../../src/native/index.ts"
import { loadModules, MODULES } from "../../../src/native/graphql/sdl/modules.ts"
import { viewOf, type SchemaView } from "../../../src/native/graphql/sdl/schema.ts"

// the rule helpers read the library functions synchronously, as the engine runs rules after their `load`
await loadModules()

/** The schema view of SDL text, located in the text. */
export const viewOfText = (text: string): SchemaView => viewOf(MODULES.parse(text), text)

/** A rule context that records what is reported (no adapter facts unless given). */
export const recordingContext = (facts?: unknown): { ctx: RuleContext<undefined>; reports: Report[] } => {
  const reports: Report[] = []
  const ctx = {
    options: {},
    state: undefined,
    profile: "native",
    report: (report: Report) => reports.push(report),
    message: (id: string) => id,
    sourceDocument: () => undefined,
    examples: () => {
      throw new Error("not used")
    },
    ...(facts === undefined ? {} : { adapterFacts: () => facts }),
  } as unknown as RuleContext<undefined>
  return { ctx, reports }
}

/** One result with its path and range. */
export interface RangedResult {
  readonly message: string
  readonly path: string
  readonly range: Range
}

/** Lints SDL text with one rule; the results with their ranges, in result order. */
export const lintRanges = async (spec: NativeRuleSpec, text: string): Promise<RangedResult[]> => {
  const preset = compilePreset({ specs: [spec], byId: () => [spec] }, "all")
  const ruleset = { ...preset, rules: { [spec.id]: preset.rules[spec.id] as PresetRule } }
  const results = await createLinter({ ruleset: asLoaded(ruleset) }).lint({ text, source: "schema.graphql" })
  return results.map((result) => ({ message: result.message, path: result.path.join("."), range: result.range }))
}

/**
 * A large valid schema that every rule accepts with its defaults: a chain of `size` described object types with ids,
 * camelCase fields and deeply wrapped list types, each with an enum, an input type and a deprecated field with a reason.
 */
export const largeSchema = (size: number, depth: number): string => {
  const wrapped = (name: string): string => `${"[".repeat(depth)}${name}${"]".repeat(depth)}`
  const parts = ['"Entry points."\ntype Query {\n  "The first node."\n  first(filter: Filter0Input): Node0\n}\n']
  for (let index = 0; index < size; index++) {
    const next = index + 1 < size ? `Node${index + 1}` : "String"
    parts.push(
      `"Node ${index}."\ntype Node${index} {\n  "Its id."\n  id: ID!\n  "The next."\n  next(filter: Filter${index + 1}Input): ${wrapped(next)}\n` +
        `  "Its state."\n  state: State${index}\n  "Old."\n  old: Int @deprecated(reason: "Use state.")\n}\n`,
      `"State ${index}."\nenum State${index} {\n  ON_HOLD\n  ACTIVE\n}\n`,
      `"Filter ${index}."\ninput Filter${index}Input {\n  "A name."\n  name: String\n}\n`,
    )
  }
  parts.push(`"Filter ${size}."\ninput Filter${size}Input {\n  "A name."\n  name: String\n}\n`)
  return parts.join("\n")
}
