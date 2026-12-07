// The frame of the Arazzo rules (Redocly CLI 2.87.0 `rules/arazzo`, `rules/respect`, MIT, see NOTICE): a rule is a set
// of Redocly visitors by type name, run on the replayed walk of the description (`walk.ts`), with a fresh state per
// document and an end step (Redocly's `Root.leave`). Reports are placed at document paths; under the Redocly profile
// a rule keeps Redocly's texts, natively fast-lint's (`docs/rule-messages.md`).

import { AspecLintError, isPlainObject, type JsonPath, type NativeRule } from "../../../core/index.ts"
import { nativeRule, type NativeRuleImplementation, type NativeRuleRequest } from "../schema/implementation.ts"
import { dataOf } from "../schema/sites.ts"
import { REDOCLY_DOCS } from "../schema/values.ts"
import { walkArazzo, type ArazzoVersion, type WalkEvent } from "./walk.ts"

export const FAMILIES = ["arazzo"] as const

/** What a visitor sees of a typed node. */
export interface Visit {
  readonly node: unknown
  readonly path: JsonPath
  readonly key: string | number
}

/** One report: a message at a document path (on its key when `onKey`). */
export interface ArazzoReport {
  readonly message: string
  readonly path: JsonPath
  readonly onKey?: boolean
  /** Further places (Redocly's further locations), on their keys. */
  readonly related?: readonly JsonPath[]
}

export type Report = (report: ArazzoReport) => void

/** Redocly's visitor of one type: a function (enter) or `{ enter, leave }`. */
export type TypeVisitor = ((visit: Visit) => void) | { enter?(visit: Visit): void; leave?(visit: Visit): void }

/** The visitors of one run over one document, and what runs when the walk ends. */
export interface Visitors {
  readonly visitors: Readonly<Record<string, TypeVisitor>>
  readonly end?: () => void
}

/** Where a check reports: the profile (Redocly's texts or fast-lint's) and the report function. */
export interface Out {
  readonly redocly: boolean
  readonly report: Report
}

/** What a rule's run gets: the profile, the options, the version and the report function. */
export interface RunContext extends Out {
  readonly redocly: boolean
  readonly options: Readonly<Record<string, unknown>>
  readonly version: ArazzoVersion
  readonly report: Report
  /** The document a source description's `url` names, when the host loaded it (`NativeRuleContext.sourceDocument`). */
  readonly sourceDocument: (url: string) => unknown
}

export interface ArazzoRuleSpec {
  readonly name: string
  /** Redocly's documentation page below its rules (`arazzo/criteria-unique`). */
  readonly docs: string
  /** The options and their native defaults (booleans). */
  readonly defaults?: Readonly<Record<string, boolean>>
  /** The types of Redocly's nested `Workflow` visitors: seen in each workflow that reaches them through `$ref`. */
  readonly nested?: readonly string[]
  /** The options each vendor's alias fixes under the native profile. */
  readonly pins?: Readonly<Record<string, Readonly<Record<string, unknown>>>>
  readonly run: (context: RunContext) => Visitors
}

/** `Redocly's text` under the Redocly profile, else fast-lint's. */
export const say = (redocly: boolean, vendor: string, native: string): string => (redocly ? vendor : native)

const invalid = (name: string, message: string): AspecLintError =>
  new AspecLintError("ruleset-invalid", `"${name}" options: ${message}`)

/** The options merged over the defaults (booleans only); Redocly's profile takes none. */
const optionsOf = (spec: ArazzoRuleSpec, request: NativeRuleRequest): Readonly<Record<string, boolean>> => {
  const defaults = spec.defaults ?? {}
  const merged: Record<string, boolean> = { ...defaults }
  for (const [key, value] of Object.entries(request.options)) {
    if (!Object.hasOwn(defaults, key)) throw invalid(spec.name, `"${key}" is not an option`)
    if (typeof value !== "boolean") throw invalid(spec.name, `"${key}" must be a boolean`)
    merged[key] = value
  }
  return merged
}

const visit = (visitor: TypeVisitor | undefined, event: WalkEvent, nested: ReadonlySet<string>): void => {
  // a node entered again is seen only by nested visitors
  if (visitor === undefined || event.ignored || (event.again && !nested.has(event.type))) return
  const view: Visit = { node: event.node, path: event.path, key: event.key }
  if (typeof visitor === "function") {
    if (event.enter) visitor(view)
  } else if (event.enter) visitor.enter?.(view)
  else visitor.leave?.(view)
}

/** A native Arazzo rule: the visitors replayed over the description's walk once per document. */
export const arazzoRule = (spec: ArazzoRuleSpec): NativeRuleImplementation => ({
  profiles: ["native", "redocly"],
  families: FAMILIES,
  defaults: spec.defaults ?? {},
  pins: spec.pins ?? {},
  create: (request): NativeRule<null> => {
    const options = optionsOf(spec, request)
    const redocly = request.profile === "redocly"
    const nested: ReadonlySet<string> = new Set(spec.nested ?? [])
    return nativeRule<null>({
      name: spec.name,
      on: ["arazzo:Document"],
      families: FAMILIES,
      documentationUrl: `${REDOCLY_DOCS}/${spec.docs}`,
      options,
      create: () => null,
      check: (_node, context) => {
        const walked = walkArazzo(dataOf(context), nested)
        const report: Report = ({ message, path, onKey, related }) =>
          context.report({
            message,
            path,
            ...(onKey === true ? { onKey: true } : {}),
            ...(related === undefined ? {} : { related: related.map((place) => ({ path: place, onKey: true })) }),
          })
        const sourceDocument = (url: string): unknown => context.sourceDocument?.(url)
        const run = spec.run({ redocly, options, version: walked.version, report, sourceDocument })
        for (const event of walked.events) visit(run.visitors[event.type], event, nested)
        run.end?.()
      },
    })
  },
})

/** A member of a value (any value: Redocly reads `value?.member`). */
export const member = (value: unknown, name: string): unknown =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? Reflect.get(value, name) : undefined

/** The items of a list (none for anything else). */
export const itemsOf = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : [])

/** The own members of an object (none for anything else). */
export const entriesOf = (value: unknown): [string, unknown][] => (isPlainObject(value) ? Object.entries(value) : [])

/** A value as Redocly's template literals print it (`${value}`). */
// oxlint-disable-next-line typescript/no-base-to-string -- Redocly prints objects and arrays as `String` does
export const text = (value: unknown): string => String(value)
