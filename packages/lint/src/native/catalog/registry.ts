// The registry of the native catalog: the format folders' rules, loaded on first use, checked once (ids, families and
// versions, option declarations, the style of every message template, examples), and found by id for presets,
// `explain` and the rule pages. A catalog that breaks a check is a defect of the linter (`internal`).

import { AspecLintError, codePointCompare } from "../../core/index.ts"
import { isCasing } from "../shared/naming/index.ts"
import { FAMILIES, FAMILY_VERSIONS } from "./families.ts"
import { messageStyleProblems } from "./messages.ts"
import { checkDeclarations } from "./options.ts"
import type { NativeRuleSpec } from "./types.ts"

/** A format folder's entry: its rules. */
interface FormatEntry {
  readonly RULES: readonly NativeRuleSpec[]
}

/** The format folders, each loaded only when the catalog is. */
const ENTRIES: readonly (() => Promise<FormatEntry>)[] = [
  () => import("../common/index.ts"),
  () => import("../schema/index.ts"),
  () => import("../openapi/index.ts"),
  () => import("../asyncapi/index.ts"),
  () => import("../arazzo/index.ts"),
  () => import("../graphql/index.ts"),
  () => import("../protobuf/index.ts"),
  () => import("../security/index.ts"),
]

/** The checked rules of the native catalog. */
export interface NativeCatalog {
  /** Every spec, by id then families (code-point order). */
  readonly specs: readonly NativeRuleSpec[]
  /** The specs of an id (several only with disjoint families); empty for an unknown id. */
  byId(id: string): readonly NativeRuleSpec[]
}

const isKnownFamily = (family: string): boolean => FAMILIES.some((known) => known === family)

/** An id is kebab-case `<subject>-<predicate>`: at least two words. */
const isRuleId = (id: string): boolean => id.includes("-") && isCasing(id, "kebab")

const targetProblems = (spec: NativeRuleSpec): string[] => {
  const problems: string[] = []
  if (spec.families.length === 0) problems.push("names no family")
  for (const family of spec.families) if (!isKnownFamily(family)) problems.push(`names the unknown family "${family}"`)
  const versions = spec.families.flatMap((family) => FAMILY_VERSIONS[family] ?? [])
  for (const version of spec.versions ?? [])
    if (!versions.includes(version)) problems.push(`names the version "${version}" outside its families`)
  return problems
}

const summaryProblems = (summary: string): string[] =>
  summary === "" || summary.includes("\n") || summary.endsWith(".") ? ["has a summary that is not one line"] : []

const messageProblems = (spec: NativeRuleSpec): string[] =>
  Object.entries(spec.rule.messages ?? {}).flatMap(([name, template]) =>
    messageStyleProblems(template).map((problem) => `message "${name}" ${problem}`),
  )

const exampleProblems = (spec: NativeRuleSpec): string[] => {
  const problems: string[] = []
  for (const kind of ["invalid", "valid"] as const)
    if (!spec.examples.some((example) => example.kind === kind)) problems.push(`has no ${kind} example`)
  for (const example of spec.examples)
    if (example.family !== undefined && !spec.families.includes(example.family))
      problems.push(`has an example of the family "${example.family}" it does not run on`)
  return problems
}

/** Every problem of one spec, without the context of the others. */
const specProblems = (spec: NativeRuleSpec): string[] => [
  ...(isRuleId(spec.id) ? [] : ["has an id that is not kebab-case <subject>-<predicate>"]),
  ...targetProblems(spec),
  ...summaryProblems(spec.summary),
  ...checkDeclarations(spec.options),
  ...messageProblems(spec),
  ...exampleProblems(spec),
]

/** Problems between specs that share an id: overlapping families, another category or summary. */
const sharedIdProblems = (spec: NativeRuleSpec, first: NativeRuleSpec): string[] => {
  const problems: string[] = []
  if (spec.families.some((family) => first.families.includes(family))) problems.push("is defined twice for a family")
  if (spec.category !== first.category) problems.push("has another category than its other definition")
  if (spec.summary !== first.summary) problems.push("has another summary than its other definition")
  return problems
}

/** Every problem of the catalog, each as `"<id>" <problem>`. */
export const checkSpecs = (specs: readonly NativeRuleSpec[]): string[] => {
  const first = new Map<string, NativeRuleSpec>()
  const problems: string[] = []
  for (const spec of specs) {
    const earlier = first.get(spec.id)
    if (earlier === undefined) first.set(spec.id, spec)
    const own = [...specProblems(spec), ...(earlier === undefined ? [] : sharedIdProblems(spec, earlier))]
    problems.push(...own.map((problem) => `${JSON.stringify(spec.id)} ${problem}`))
  }
  return problems
}

const compareSpecs = (a: NativeRuleSpec, b: NativeRuleSpec): number =>
  codePointCompare(a.id, b.id) || codePointCompare(a.families.join(" "), b.families.join(" "))

/** The catalog of the specs; throws `internal` with every problem when a check fails. */
export const buildCatalog = (specs: readonly NativeRuleSpec[]): NativeCatalog => {
  const problems = checkSpecs(specs)
  if (problems.length > 0)
    throw new AspecLintError("internal", `The native rule catalog is invalid:\n${problems.join("\n")}`)
  const sorted = [...specs].sort(compareSpecs)
  const byId = new Map<string, NativeRuleSpec[]>()
  for (const spec of sorted) byId.set(spec.id, [...(byId.get(spec.id) ?? []), spec])
  return { specs: sorted, byId: (id) => byId.get(id) ?? [] }
}

let loaded: Promise<NativeCatalog> | undefined

/** The native catalog: every format folder's rules, loaded and checked once. */
export const loadNativeCatalog = (): Promise<NativeCatalog> => {
  loaded ??= Promise.all(ENTRIES.map((load) => load())).then((entries) =>
    buildCatalog(entries.flatMap((entry) => entry.RULES)),
  )
  return loaded
}
