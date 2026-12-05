// A declarative rule (`on` / `formats` / `when` / `then`, design 04 §4.2) compiled to a native rule of the IR: a kind
// subscription over the model crawl whose `check` runs the compiled checks; `unique` keeps its values in the rule's
// per-document state, so the rule is a collector.

import type { Format, JsonPath, NativeRule, SeverityOrOff } from "@aspec/lint-core"
import { compileCheck, failuresOf, passes } from "./compile.ts"
import { AssertionDefinitionError, type Check, type RunState } from "./types.ts"
import { CANONICAL_KINDS, FAMILY_FORMATS, FORMAT_KINDS, FORMATS } from "./vocabulary.ts"

/** A declarative rule as `fast-lint.yaml` writes it, with the severity already resolved. */
export interface DeclarativeRuleDefinition {
  readonly name: string
  /** Canonical kinds (`Operation`) or format kinds (`oas:Operation`, `proto:Method`). */
  readonly on: unknown
  /** Families (`openapi`, `asyncapi`, `protoapi`) or Spectral format names (`oas3_1`, `aas2_6`). */
  readonly formats?: readonly string[] | undefined
  /** Checks the node must pass for the rule to apply (one or a list). */
  readonly when?: unknown
  /** Checks whose failures are reported (one or a list; each item reports its own). */
  readonly then: unknown
  readonly description?: string | undefined
  /** Spectral message template (`{{error}}`, `{{property}}`, `{{value}}`, `{{path}}`, `{{description}}`). */
  readonly message?: string | undefined
  readonly severity?: SeverityOrOff | undefined
  /** Crawl the resolved tree instead of the bundle as written. */
  readonly resolved?: boolean | undefined
  readonly documentationUrl?: string | undefined
  readonly categories?: readonly string[] | undefined
  readonly aliases?: readonly string[] | undefined
  readonly enabled?: boolean | undefined
}

const KINDS: ReadonlySet<string> = new Set<string>([...CANONICAL_KINDS, ...FORMAT_KINDS])

const listOf = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : [value])

const kindsOf = (on: unknown): readonly string[] => {
  const kinds = listOf(on)
  if (kinds.length === 0) throw new AssertionDefinitionError(`"on" must name at least one kind`, ["on"])
  return kinds.map((kind, index) => {
    if (typeof kind === "string" && KINDS.has(kind)) return kind
    throw new AssertionDefinitionError(
      `unknown kind ${JSON.stringify(kind)}`,
      Array.isArray(on) ? ["on", index] : ["on"],
    )
  })
}

/** The IR formats of a rule's `formats`: a family stands for its major formats. */
const formatsOf = (names: readonly string[] | undefined): readonly Format[] | null => {
  if (names === undefined) return null
  const formats = new Set<Format>()
  names.forEach((name, index) => {
    const listed = FAMILY_FORMATS[name] ?? (FORMATS[name] === undefined ? undefined : [FORMATS[name]])
    if (listed === undefined)
      throw new AssertionDefinitionError(`unknown format or family ${JSON.stringify(name)}`, ["formats", index])
    for (const format of listed) formats.add(format)
  })
  return [...formats]
}

const checksOf = (value: unknown, key: "when" | "then", nextId: () => number): readonly Check[] => {
  if (value === undefined) return []
  const items = listOf(value)
  return items.map((item, index) =>
    compileCheck(item, { unique: key === "then", path: Array.isArray(value) ? [key, index] : [key], nextId }),
  )
}

const newState = (): RunState => ({ root: undefined, referenced: undefined, unique: new Map() })

/** Compiles a declarative rule; throws `AssertionDefinitionError` with the path of the offending value. */
export const declarativeRule = (definition: DeclarativeRuleDefinition): NativeRule<RunState> => {
  let id = 0
  const nextId = (): number => id++
  const on = kindsOf(definition.on)
  const when = checksOf(definition.when, "when", nextId)
  const then = checksOf(definition.then, "then", nextId)
  if (then.length === 0) throw new AssertionDefinitionError(`"then" must hold at least one check`, ["then"])
  return {
    type: "native",
    name: definition.name,
    description: definition.description ?? null,
    message: definition.message ?? null,
    severity: definition.severity ?? 1,
    ...(definition.enabled === undefined ? {} : { enabled: definition.enabled }),
    recommended: true,
    formats: formatsOf(definition.formats),
    documentationUrl: definition.documentationUrl ?? null,
    ...(definition.aliases === undefined ? {} : { aliases: definition.aliases }),
    ...(definition.categories === undefined ? {} : { categories: definition.categories }),
    on,
    needs: definition.resolved === true ? "resolved" : "raw",
    options: {},
    families: null,
    create: newState,
    check(node, context, state) {
      const writtenRef = context.writtenRef === undefined ? undefined : (path: JsonPath) => context.writtenRef?.(path)
      const env = { node, state, formats: context.document.formats, writtenRef }
      if (!passes(when, env)) return
      for (const failure of failuresOf(then, env)) context.report({ message: failure.message, path: failure.path })
    },
  }
}
