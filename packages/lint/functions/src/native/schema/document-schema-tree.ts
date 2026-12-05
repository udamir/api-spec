// `document-schema` as a tree rule (design chapter 16 §16.8.1 class V and X, stage T2): the type-tree check (Redocly's
// `struct`, the native `validator: type-tree`) at the document's root, as the v1 rule runs it; the reference loops as a
// `"/**"` path rule on `$ref` members, as written (each `$ref` object once, at its first place in walk order, which is
// the v1 rule's private walk's order), instead of a walk of its own; the pattern-syntax facet as a collector on the
// pattern kinds, which replaces the v1 rule's read of the model's index (`nodes(kind)` after the crawl): every node of
// the pattern kinds is visited, a `pattern` that is a string is compiled once per object, and a pattern that is no
// regular expression is reported in `finalize` at the place the v1 rule reports it (the first node of the object in
// kind order, then crawl order).
import {
  defineRule,
  getProp,
  type JsonPath,
  type NodeView,
  type PathTree,
  type RuleContext,
  type RuleDefinition,
} from "@aspec/lint-core"
import { quote } from "../messages.ts"
import { loopMessage } from "./document-schema-loops.ts"
import { isRefLoop } from "./document-schema-refs.ts"
import { PATTERN_KINDS } from "./document-schema-patterns.ts"
import { versionOf, type TreeVersion } from "./document-schema-trees.ts"
import { structReport, walkStruct, type Settings } from "./document-schema-check.ts"

/** A pattern that is no regular expression: the rank of the kind it was first met as, and where. */
interface Bad {
  readonly pattern: string
  rank: number
  path: JsonPath
}

/** The run of the port on one document. */
interface DocumentState {
  /** The document's type-tree version (set at the root; undefined: no check). */
  version: TreeVersion | undefined
  /** Objects whose `pattern` compiled. */
  root: unknown
  readonly refs: Set<unknown>
  readonly ok: Set<unknown>
  readonly bad: Map<unknown, Bad>
}

/** True when a pattern is an ECMA-262 regular expression. */
const compiles = (pattern: string): boolean => {
  try {
    return new RegExp(pattern) instanceof RegExp
  } catch {
    return false
  }
}

/** A node of the pattern kinds: its `pattern` compiled once per object, a bad one kept at its first place by rank. */
const patternVisit = (node: NodeView, ctx: RuleContext<DocumentState>): void => {
  const value = node.value
  const pattern = getProp(value, "pattern")
  if (typeof pattern !== "string") return
  const state = ctx.state
  if (state.ok.has(value)) return
  const rank = PATTERN_KINDS.indexOf(node.kind)
  const bad = state.bad.get(value)
  if (bad === undefined) {
    if (compiles(pattern)) state.ok.add(value)
    else state.bad.set(value, { pattern, rank, path: node.path })
  } else if (rank < bad.rank) {
    bad.rank = rank
    bad.path = node.path
  }
}

/** The root: the version, and the type tree (Redocly's `struct`, or the native type-tree validator). */
const rootVisit =
  (settings: Settings) =>
  (node: NodeView, ctx: RuleContext<DocumentState>): void => {
    const root = node.value
    const version = versionOf(root)
    ctx.state.version = version
    if (version !== undefined) ctx.state.root = root
    if (version === undefined) return
    if (settings.typeTree)
      walkStruct(root, version, settings.redocly, (visit, problem) => {
        ctx.report(structReport(visit, problem))
      })
  }

const finalize = (ctx: RuleContext<DocumentState>): void => {
  if (ctx.state.version === undefined) return
  for (const bad of ctx.state.bad.values())
    ctx.report({ message: `Pattern ${quote(bad.pattern)} is not a regular expression`, at: [...bad.path, "pattern"] })
}

/** A `$ref` member anywhere, as written: its object reported once when its chain loops without reaching a value. */
const loopVisit = (node: NodeView, ctx: RuleContext<DocumentState>): void => {
  const ref = node.value
  const object = node.container
  if (typeof ref !== "string" || ctx.state.refs.has(object)) return
  ctx.state.refs.add(object)
  if (ctx.state.root !== undefined && isRefLoop(ctx.state.root, object)) ctx.report({ message: loopMessage(ref) })
}

const LOOP_KEYS: PathTree<DocumentState> = { "/$ref": { visit: loopVisit } }
const LOOPS: PathTree<DocumentState> = { ...LOOP_KEYS, "/**": LOOP_KEYS }

/** The port of a request's settings (`families` as the v1 rule's). */
export const documentSchemaPort = (
  settings: Settings,
  families: NonNullable<RuleDefinition["families"]>,
): RuleDefinition =>
  defineRule<DocumentState>({
    id: "document-schema",
    severity: "warn",
    families,
    once: false,
    kinds: {
      Api: rootVisit(settings),
      ...(settings.patternSyntax ? Object.fromEntries(PATTERN_KINDS.map((kind) => [kind, patternVisit])) : {}),
    },
    ...(settings.redocly ? {} : { paths: { openapi: LOOPS, asyncapi: LOOPS, arazzo: LOOPS } }),
    create: () => ({ version: undefined, root: undefined, refs: new Set(), ok: new Set(), bad: new Map() }),
    finalize,
  })
