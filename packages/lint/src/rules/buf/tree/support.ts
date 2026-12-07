// The buf lint rules as tree rules on the ProtoAPI kind tree (design chapter 16 §16.6.5, stage T6): the shared parts.
// A port is a `defineRule` definition built per rule of a protoapi ruleset (its `ignore` and `ignore_only` paths) and
// carried by the v1 rule (`NativeRule.tree`): the tree engine runs it in its one walk, the model engine keeps running
// the rule function at the document root (the oracle of the engine differential) until T7. Each port keeps its
// function's results, places and order byte for byte; own-file filtering (D-08) and the options are the function's.

import { getProp, getString, isObject } from "../../../core/index.ts"
import type {
  JsonObject,
  JsonPath,
  NodeView,
  Options,
  ParentView,
  RuleContext,
  RuleDefinition,
} from "../../../core/index.ts"
import type { Locate } from "../files.ts"
import { resolveOptions, type ResolvedOptions } from "../rule.ts"

/** A port as built: its id is the rule's name, set by the ruleset. */
export type BufPortRule = Omit<RuleDefinition<BufState>, "id">

/** The port of a buf rule for the paths whose results are dropped (`buf.yaml` `ignore` and `ignore_only`). */
export type BufPort = (ignore: readonly string[]) => BufPortRule

/** What every port reads in one run: the options with buf's defaults and which files are linted. */
export class BufState {
  readonly options: ResolvedOptions
  /** The `files` option: the linted files; undefined: every file the document does not mark `bundled`. */
  readonly listed: ReadonlySet<string> | undefined
  /** The document's `files` map, read on the first visit when no files are listed. */
  files: unknown = undefined

  constructor(options: Options) {
    this.options = resolveOptions(options)
    this.listed = listedFiles(options["files"])
  }
}

const listedSets = new WeakMap<readonly unknown[], ReadonlySet<string>>()

/** The `files` option as a set (one per option array: every rule of a ruleset shares it). */
const listedFiles = (files: unknown): ReadonlySet<string> | undefined => {
  if (!Array.isArray(files)) return undefined
  let set = listedSets.get(files)
  if (set === undefined) {
    set = new Set(files.filter((file: unknown): file is string => typeof file === "string"))
    listedSets.set(files, set)
  }
  return set
}

/** A fresh state (the `create` of every port). */
export const bufState = (options: Options): BufState => new BufState(options)

type Node = NodeView | ParentView

/** The document: the value of the topmost kind node above. */
export const documentOf = (node: Node): unknown => {
  let top: Node = node
  for (let parent = top.parent(); parent !== undefined; parent = top.parent()) top = parent
  return top.value
}

const NO_FILES = {}

/** What decides which files are linted: the listed files, else the document's `files` map (read on first use). */
export const scopeOf = (state: BufState, node: Node): unknown => {
  const listed = state.listed
  if (listed !== undefined) return listed
  state.files ??= getProp(documentOf(node), "files") ?? NO_FILES
  return state.files
}

/** True when the file is linted in a scope: listed, else a file of the document that is not `bundled`. */
export const lintsIn = (scope: unknown, file: string): boolean => {
  if (scope instanceof Set) return scope.has(file)
  const entry = getProp(scope, file)
  return isObject(entry) && entry["bundled"] !== true
}

/** True when the file is linted: listed, else a file of the document that is not `bundled` (the functions' `own`). */
export const lints = (state: BufState, node: Node, file: string): boolean => lintsIn(scopeOf(state, node), file)

const EMPTY: JsonObject = {}

/** A kind node's value: an object (the walk visits kind nodes at objects only). */
export const objectOf = (node: NodeView): JsonObject => {
  const value = node.value
  // the walk dispatches kind visitors at objects only
  /* v8 ignore start */
  return isObject(value) ? value : EMPTY
  /* v8 ignore stop */
}

/** The declaring file of a top-level element (message, enum, extension, service). */
export const ownFile = (value: unknown): string => getString(value, "file") ?? ""

/** The declaring file of a member (field, oneof, enum value, method): its owner's. */
export const ownerFile = (node: NodeView): string => ownFile(node.parent()?.value)

/** A top-level element's short name: its `title`, else the last segment of its fully qualified key. */
export const elementName = (value: unknown, key: unknown): string => {
  const title = getString(value, "title")
  if (title !== undefined) return title
  const text = String(key)
  return text.slice(text.lastIndexOf(".") + 1)
}

/** buf's path match: the file itself or a file below a directory; `.` is the whole module. */
export const isUnder = (file: string, paths: readonly string[]): boolean =>
  paths.some((path) => path === "." || file === path || file.startsWith(`${path}/`))

/**
 * Reports a result in `file` unless the file is ignored: at the visited node, or at `at` (absolute), with `path`
 * below the visited node.
 */
export const emit = (
  ctx: RuleContext<BufState>,
  ignore: readonly string[],
  file: string,
  report: { readonly message: string; readonly at?: JsonPath; readonly path?: JsonPath },
): void => {
  if (ignore.length > 0 && isUnder(file, ignore)) return
  ctx.report(report)
}

/** Where the module's paths are written, from the bundle's facts (undefined without them). */
export const locator = (ctx: RuleContext<BufState>): Locate | undefined => {
  const facts = ctx.bundle
  return facts?.range === undefined ? undefined : (path) => facts.range?.(path)
}

/** The family every port runs on. */
export const PROTOAPI: readonly string[] = ["protoapi"]

/** The fields every port shares (`warn`: the ruleset sets the severity; every node visit, as the functions' index). */
export const port = (parts: Omit<BufPortRule, "severity" | "families" | "once">): BufPortRule => ({
  severity: "warn",
  families: PROTOAPI,
  once: false,
  create: bufState,
  ...parts,
})
