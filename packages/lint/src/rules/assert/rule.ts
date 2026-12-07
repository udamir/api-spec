// A declarative rule (`on` or `kinds` / `paths` / `follow` / `formats` / `when` / `then`, design 04 §4.2 and chapter 16
// §16.4.6) compiled to a native rule of the IR. A rule with kind targets only is a kind subscription whose `check` runs
// the compiled checks (the tree engine runs it through the v1 adapter, the model engine on its crawl, as before the
// superset); a rule with path targets (`paths`, or `follow: resolved`) is a tree rule (`NativeRule.tree`) that always
// runs on the tree engine. `unique` and `definedAt` keep their values in the rule's per-document state, so the rule is
// a collector; `definedAt` reports after the walk.

import { isPlainObject, type Format, type JsonPath, type NativeRule, type SeverityOrOff } from "../../core/index.ts"
import { compileCheck, failuresOf, passes } from "./compile.ts"
import { definedFailures } from "./structure.ts"
import { kindList, pathTargets, treeDefinition, type CheckCompiler } from "./tree-rule.ts"
import { AssertionDefinitionError, type Check, type RunState } from "./types.ts"
import { FAMILY_FORMATS, FORMATS } from "./vocabulary.ts"

/** A declarative rule as `fast-lint.yaml` writes it, with the severity already resolved. */
export interface DeclarativeRuleDefinition {
  readonly name: string
  /** Canonical kinds (`Operation`) or format kinds (`oas:Operation`, `proto:Method`). */
  readonly on?: unknown
  /** A synonym of `on`. */
  readonly kinds?: unknown
  /** Path targets per API type: nested json-crawl keys or compact patterns, positions with `when`/`then`/`kinds`. */
  readonly paths?: unknown
  /** `written` (default) or `resolved`: path targets see references as written or followed (Spectral's resolved). */
  readonly follow?: unknown
  /** `spectral`: the checks read `field` and treat absent subjects as Spectral's core functions do (`CheckOptions`). */
  readonly dialect?: unknown
  /** Families (`openapi`, `asyncapi`, `protoapi`) or Spectral format names (`oas3_1`, `aas2_6`). */
  readonly formats?: readonly string[] | undefined
  /** Checks the node must pass for the rule to apply (one or a list). */
  readonly when?: unknown
  /** Checks whose failures are reported (one or a list; each item reports its own); path positions may hold their own. */
  readonly then?: unknown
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

const listOf = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : [value])

/** The kind targets (`on`, or its synonym `kinds`); undefined without either. */
const kindsOf = (definition: DeclarativeRuleDefinition): readonly string[] | undefined => {
  const { on, kinds } = definition
  if (on !== undefined && kinds !== undefined)
    throw new AssertionDefinitionError(`"on" and "kinds" exclude each other`, ["kinds"])
  if (on !== undefined) return kindList(on, ["on"])
  return kinds === undefined ? undefined : kindList(kinds, ["kinds"])
}

const followOf = (definition: DeclarativeRuleDefinition): "written" | "resolved" => {
  const { follow } = definition
  if (follow === undefined) return definition.resolved === true ? "resolved" : "written"
  if (follow === "written" || follow === "resolved") return follow
  throw new AssertionDefinitionError(`"follow" must be "written" or "resolved"`, ["follow"])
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

/** What compiling the checks of one rule shares: the ids of stateful assertions, the dialect. */
interface Compiling {
  readonly nextId: () => number
  readonly spectral: boolean
}

const checksOf = (
  value: unknown,
  key: "when" | "then",
  compiling: Compiling,
  path: readonly (string | number)[] = [key],
): readonly Check[] => {
  if (value === undefined) return []
  const items = listOf(value)
  return items.map((item, index) =>
    compileCheck(item, {
      unique: key === "then",
      path: Array.isArray(value) ? [...path, index] : path,
      nextId: compiling.nextId,
      spectral: compiling.spectral,
    }),
  )
}

const spectralOf = (definition: DeclarativeRuleDefinition): boolean => {
  const { dialect } = definition
  if (dialect !== undefined && dialect !== "spectral")
    throw new AssertionDefinitionError(`"dialect" must be "spectral" (or "redocly", compiled by the loader)`, [
      "dialect",
    ])
  return dialect === "spectral"
}

const newState = (): RunState => ({ root: undefined, referenced: undefined, unique: new Map(), defined: new Map() })

/** True when a check list holds a `definedAt` item (allowed in top-level `then` items only). */
const definesAt = (then: unknown): boolean => listOf(then).some((item) => isPlainObject(item) && "definedAt" in item)

/** What every compilation of a declarative rule shares: its IR fields. */
const baseOf = (definition: DeclarativeRuleDefinition) => ({
  type: "native" as const,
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
  options: {},
  families: null,
  create: newState,
})

/** A rule with path targets: a tree rule (always on the tree engine). */
const treeRuleOf = (
  definition: DeclarativeRuleDefinition,
  kinds: readonly string[] | undefined,
  compiling: Compiling,
): NativeRule<RunState> => {
  const compiler: CheckCompiler = { checks: (value, key, path) => checksOf(value, key, compiling, path) }
  const rule = {
    when: checksOf(definition.when, "when", compiling),
    // oxlint-disable-next-line unicorn/no-thenable -- the rule's `then` checks
    then: checksOf(definition.then, "then", compiling),
  }
  if (kinds !== undefined && rule.then.length === 0)
    throw new AssertionDefinitionError(`"then" must hold at least one check`, ["then"])
  const paths = definition.paths === undefined ? undefined : pathTargets(definition.paths, rule, compiler)
  const tree = treeDefinition({
    id: definition.name,
    kinds,
    rule,
    paths,
    follow: followOf(definition),
    create: newState,
  })
  return { ...baseOf(definition), on: [], needs: "raw", route: "tree", tree }
}

/** Reports the `definedAt` failures of a v1 run after the crawl (paths of the crawled tree). */
const finalizeDefined = (state: RunState, context: Parameters<NonNullable<NativeRule["finalize"]>>[1]): void => {
  for (const failure of definedFailures(state, context.root ?? context.document.data))
    context.report({ message: failure.message, path: failure.path })
}

/** Compiles a declarative rule; throws `AssertionDefinitionError` with the path of the offending value. */
export const declarativeRule = (definition: DeclarativeRuleDefinition): NativeRule<RunState> => {
  let id = 0
  const compiling: Compiling = { nextId: () => id++, spectral: spectralOf(definition) }
  const kinds = kindsOf(definition)
  const follow = followOf(definition)
  if (definition.paths !== undefined || (definition.follow !== undefined && follow === "resolved"))
    return treeRuleOf(definition, kinds, compiling)
  if (kinds === undefined) throw new AssertionDefinitionError(`a rule needs "on" (or "kinds") or "paths"`, [])
  const when = checksOf(definition.when, "when", compiling)
  const then = checksOf(definition.then, "then", compiling)
  if (then.length === 0) throw new AssertionDefinitionError(`"then" must hold at least one check`, ["then"])
  return {
    ...baseOf(definition),
    on: kinds,
    needs: definition.resolved === true ? "resolved" : "raw",
    check(node, context, state) {
      const writtenRef = context.writtenRef === undefined ? undefined : (path: JsonPath) => context.writtenRef?.(path)
      const env = { node, state, formats: context.document.formats, writtenRef }
      if (!passes(when, env)) return
      for (const failure of failuresOf(then, env)) context.report({ message: failure.message, path: failure.path })
    },
    ...(definesAt(definition.then) ? { finalize: finalizeDefined } : {}),
  }
}
