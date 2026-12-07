// A Spectral rule as a TypeScript tree rule (design chapter 16 §16.7.3, `convert --emit ts`): `defineRule` with one path
// tree per API type (the certified `given`s, `pathTreeOf`'s keys, merged), `follow` from `resolved`, `versions` from the
// rule's formats, and each `then` item a visitor that calls its function as Spectral's runner does: `spectralKernel`
// for a core function, `hosted` for the ruleset's own function imported from its module. Every core function converts
// (also those the declarative vocabulary lacks, such as `alphabetical` and `unreferencedReusableObject`), and so does a
// custom function a loaded module exports. Filters stay with the YAML output (a `when` there).

import type { Format, SeverityOrOff, SpectralRule, ThenClause } from "@api-spec/lint-core"
import type { Certified } from "@api-spec/lint-query"
import type { Certification } from "./certify.ts"
import type { MutationTarget } from "./mutate.ts"
import { isAsyncFunction, provenanceOf, type Provenance } from "./provenance.ts"
import { givenTree, mergeSourceTrees, treeText, type SourceTree, type Visits } from "./ts-tree.ts"

/** What a rule written as TypeScript is made of. */
export interface TsRule {
  /** The rule's source, given the expression that reaches each of its functions and its identifier. */
  readonly source: (expression: (provenance: Provenance) => string, id: string) => string
  readonly target: MutationTarget
}

/** A rule written as TypeScript, at its fidelity level; or why it is not. */
export type TsConversion =
  | (TsRule & { readonly fidelity: "exact"; readonly reason?: undefined })
  | (TsRule & { readonly fidelity: "approximate"; readonly reason: string })
  | { readonly fidelity: "not convertible"; readonly reason: string }

class Refused extends Error {}

const refuse = (reason: string): never => {
  throw new Refused(reason)
}

/** A member name in an object literal: bare when it is an identifier. */
const keyText = (key: string): string => (/^[A-Za-z_$][\w$]*$/.test(key) ? key : JSON.stringify(key))

/** A primitive JSON value as a literal; undefined for anything else. */
const primitive = (value: unknown): string | undefined => {
  if (value === null || typeof value === "boolean" || typeof value === "string") return JSON.stringify(value)
  if (typeof value !== "number") return undefined
  return Number.isFinite(value) ? String(value) : refuse("a number JSON cannot write")
}

const isPlainObject = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && Object.getPrototypeOf(value) === Object.prototype

/** A value as a JavaScript literal: JSON values and regular expressions (a JavaScript ruleset's patterns). */
export const literal = (value: unknown): string => {
  const text = primitive(value)
  if (text !== undefined) return text
  if (value instanceof RegExp) return `new RegExp(${JSON.stringify(value.source)}, ${JSON.stringify(value.flags)})`
  if (Array.isArray(value)) return `[${value.map(literal).join(", ")}]`
  if (!isPlainObject(value)) return refuse(`function options hold a value with no source form (${typeof value})`)
  const members = Object.entries(value).map(([key, item]) => `${keyText(key)}: ${literal(item)}`)
  return members.length === 0 ? "{}" : `{ ${members.join(", ")} }`
}

/** A Spectral format as a tree rule names it: its Spectral name, API type and catalog versions. */
interface FormatForm {
  readonly name: string
  readonly family: string
  readonly versions: readonly string[]
}

/** The formats a tree rule can name, by Spectral's display name (a format of no version form leaves the rule to YAML). */
const FORMS: Readonly<Record<string, FormatForm>> = {
  "OpenAPI 2.0 (Swagger)": { name: "oas2", family: "openapi", versions: ["oas2"] },
  "OpenAPI 3.x": { name: "oas3", family: "openapi", versions: ["oas3_0", "oas3_1", "oas3_2"] },
  "OpenAPI 3.0.x": { name: "oas3_0", family: "openapi", versions: ["oas3_0"] },
  "OpenAPI 3.1.x": { name: "oas3_1", family: "openapi", versions: ["oas3_1"] },
  "OpenAPI 3.2.x": { name: "oas3_2", family: "openapi", versions: ["oas3_2"] },
  "AsyncAPI 2.x": { name: "aas2", family: "asyncapi", versions: ["async2"] },
  "AsyncAPI 3.x": { name: "aas3", family: "asyncapi", versions: ["async3"] },
  "Arazzo 1.0.x": { name: "arazzo1_0", family: "arazzo", versions: ["arazzo1"] },
}

const formOf = (format: Format): FormatForm =>
  FORMS[format.displayName] ?? refuse(`the format ${format.displayName} has no version form`)

const PATH_FAMILIES = ["openapi", "asyncapi", "arazzo"] as const

/** The rule's families and versions: its formats' (`null`: every API type, no version limit). */
const scopeOf = (formats: readonly Format[] | null): { families: readonly string[]; versions?: readonly string[] } => {
  if (formats === null) return { families: PATH_FAMILIES }
  const forms = formats.map(formOf)
  return {
    families: [...new Set(forms.map((form) => form.family))],
    versions: [...new Set(forms.flatMap((form) => form.versions))],
  }
}

/** The authored severity of an active rule (an inactive one is not converted). */
const SEVERITY_LABELS: Readonly<Record<SeverityOrOff, string>> = {
  [-1]: "warn",
  0: "error",
  1: "warn",
  2: "info",
  3: "hint",
}

/** The rule as Spectral's function context and message see it (`SpectralRuleInfo`). */
const infoOf = (rule: SpectralRule): string => {
  const members = [
    `name: ${JSON.stringify(rule.name)}`,
    ...(rule.message === null ? [] : [`message: ${JSON.stringify(rule.message)}`]),
    ...(rule.description === null ? [] : [`description: ${JSON.stringify(rule.description)}`]),
    `severity: ${JSON.stringify(SEVERITY_LABELS[rule.severity])}`,
    ...(rule.resolved ? [] : ["resolved: false"]),
    ...(rule.formats === null ? [] : [`formats: ${literal(rule.formats.map((format) => formOf(format).name))}`]),
  ]
  return `{ ${members.join(", ")} }`
}

/** A `then` item and where its function comes from. */
interface Item {
  readonly clause: ThenClause
  readonly provenance: Provenance
}

/** A `then` item's visitor: `spectralKernel(name, then, info)`, or `hosted(fn, then, info)` given the function. */
const visitorText = (item: Item, key: boolean, expression: (provenance: Provenance) => string, info: string) => {
  const { clause, provenance } = item
  const then = [
    ...(clause.field === undefined ? [] : [`field: ${JSON.stringify(clause.field)}`]),
    ...(clause.functionOptions === undefined ? [] : [`functionOptions: ${literal(clause.functionOptions)}`]),
    ...(key ? ["key: true"] : []),
  ]
  const thenText = then.length === 0 ? "{}" : `{ ${then.join(", ")} }`
  return provenance.kind === "core"
    ? `spectralKernel(${JSON.stringify(provenance.name)}, ${thenText}, ${info})`
    : `hosted(${expression(provenance)}, ${thenText}, ${info})`
}

/** Where each `then` item's function comes from; a function no loaded module exports, or an async one, refuses. */
const itemsOf = (rule: SpectralRule): Item[] =>
  rule.then.map((clause) => {
    const name = clause.functionName || clause.function.name || "(anonymous)"
    if (isAsyncFunction(clause.function)) refuse(`the function ${name} is asynchronous, which is not hosted`)
    const provenance =
      provenanceOf(clause.function) ?? refuse(`the function ${name} is exported by no module the ruleset loaded`)
    return { clause, provenance }
  })

interface Parts {
  readonly rule: SpectralRule
  readonly certified: readonly Certified[]
  readonly items: readonly Item[]
}

/** The declarations: the rule info, a visitor group per kind of `given` (value, key), the path tree, the rule. */
const sourceOf = (parts: Parts, expression: (provenance: Provenance) => string, id: string): string => {
  const { rule, certified, items } = parts
  const info = `${id}Info`
  const declarations = [`const ${info} = ${infoOf(rule)} as const`]
  const groups = new Map<boolean, Visits>()
  const groupOf = (key: boolean): Visits => {
    let group = groups.get(key)
    if (group !== undefined) return group
    const visitors = items.map((item) => visitorText(item, key, expression, info))
    const many = visitors.length > 1
    group = { id: `${id}${key ? "Key" : ""}Visit${many ? "s" : ""}`, many }
    groups.set(key, group)
    declarations.push(`const ${group.id} = ${many ? `[\n  ${visitors.join(",\n  ")},\n]` : visitors.join("")}`)
    return group
  }
  const tree: SourceTree = mergeSourceTrees(certified.map((given) => givenTree(given, groupOf(given.key))))
  declarations.push(`const ${id}Paths: PathTree = ${treeText(tree)}`, ruleText(rule, id))
  return declarations.join("\n")
}

/** The `defineRule` call. */
const ruleText = (rule: SpectralRule, id: string): string => {
  const scope = scopeOf(rule.formats)
  const members = [
    `id: ${JSON.stringify(rule.name)}`,
    `severity: ${JSON.stringify(SEVERITY_LABELS[rule.severity])}`,
    ...(rule.description === null ? [] : [`description: ${JSON.stringify(rule.description)}`]),
    ...(rule.documentationUrl === null ? [] : [`documentationUrl: ${JSON.stringify(rule.documentationUrl)}`]),
    `families: ${literal(scope.families)}`,
    ...(scope.versions === undefined ? [] : [`versions: ${literal(scope.versions)}`]),
    `follow: ${JSON.stringify(rule.resolved ? "resolved" : "written")}`,
    `paths: { ${scope.families.map((family) => `${family}: ${id}Paths`).join(", ")} }`,
  ]
  return `export const ${id} = defineRule({\n${members.map((member) => `  ${member},`).join("\n")}\n})`
}

/** Why a rule with a filter is not TypeScript: the YAML output writes it (as a position's `when`). */
export const FILTER_REASON = "a filter is written as YAML (`when`)"

const NO_FORMATS = "no formats: Spectral runs the rule on documents of any format, path targets on API documents only"

/** Converts a Spectral rule to TypeScript; `target`: where it checks (the verifier mutates there). */
export const convertToTypeScript = (
  rule: SpectralRule,
  certification: Certification,
  target: MutationTarget,
): TsConversion => {
  try {
    if ("reason" in certification) return { fidelity: "not convertible", reason: certification.reason }
    const certified = certification.certified.map(([, given]) => given)
    if (rule.then.length === 0) refuse("it has no then items")
    if (certified.some((given) => given.filter !== undefined)) refuse(FILTER_REASON)
    scopeOf(rule.formats)
    for (const clause of rule.then) if (clause.functionOptions !== undefined) literal(clause.functionOptions)
    const parts: Parts = { rule, certified, items: itemsOf(rule) }
    const source = (expression: (provenance: Provenance) => string, id: string): string =>
      sourceOf(parts, expression, id)
    return rule.formats === null
      ? { fidelity: "approximate", reason: NO_FORMATS, source, target }
      : { fidelity: "exact", source, target }
  } catch (error) {
    /* v8 ignore next -- the conversion refuses with Refused only */
    if (!(error instanceof Refused)) throw error
    return { fidelity: "not convertible", reason: error.message }
  }
}
