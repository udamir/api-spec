// Test support for the native API rules (imported by the tests only): creates a rule from its implementation, runs the
// tree-rule port it carries (`NativeRule.tree`) on the tree engine's walk of a document and lists the reports as
// `[file#]pointer[@key] message[ from pointer][ !forced severity]` lines.

import type { JsonPath, UnresolvedReference, WrittenReference } from "../../src/core/index.ts"
import { Sink, adaptNative, runTree } from "../../src/engine/tree/index.ts"
import { builtinTree } from "../../src/kinds/index.ts"
import { detectFormats, treeKey } from "../../src/model/index.ts"
import type { NativeRuleImplementation, NativeRuleRequest } from "../../src/rules/native/api/types.ts"
import { assertNativeStyle } from "./message-style.ts"

const pointer = (path: JsonPath): string => path.map((segment) => `/${String(segment)}`).join("")

export interface RunOptions extends Partial<NativeRuleRequest> {
  readonly unresolved?: readonly UnresolvedReference[]
  /** The `$ref` as written at a path (the engine's `writtenRef` on the bundle), by pointer. */
  readonly written?: Readonly<Record<string, WrittenReference>>
  /** The entry's source and data as written (default: no source, the data itself). */
  readonly source?: string
  readonly entry?: unknown
}

/** The reports of an implementation's rule on `data` (default request: the native profile, no options). */
export const runNative = (
  implementation: NativeRuleImplementation,
  data: unknown,
  options: RunOptions = {},
): string[] => {
  const request: NativeRuleRequest = {
    profile: options.profile ?? "native",
    options: options.options ?? {},
    facets: options.facets ?? [null],
    alias: options.alias ?? null,
  }
  const sink = new Sink()
  const written = options.written
  runTree({
    rules: [adaptNative(implementation.create(request))],
    tree: builtinTree(treeKey(detectFormats(data))),
    root: data,
    sink,
    sinkTree: "model-raw",
    writtenRef: (path) => written?.[pointer(path)],
    bundle: {
      source: options.source ?? null,
      data: options.entry ?? data,
      // a test that names written references stands for a bundle of several files
      bundled: written !== undefined,
      writtenRef: (path) => written?.[pointer(path)],
      unresolved: () => options.unresolved ?? [],
    },
  })
  // the native profile's messages follow the style guide
  if (request.profile !== "redocly")
    for (const result of sink.results) if (!result.error) assertNativeStyle(result.message)
  return sink.results.map(({ path, message, extras }) => {
    const location = extras?.location
    const at = location === undefined ? pointer(path) : `${String(location.source)}#${pointer(location.path)}`
    const from = extras?.from === undefined ? "" : ` from ${pointer(extras.from.path)}`
    const severity = extras?.severity === undefined ? "" : ` !${String(extras.severity)}`
    return `${at}${extras?.onKey === true ? "@key" : ""} ${message}${from}${severity}`
  })
}

/** The reports under both profiles. */
export const runBoth = (
  implementation: NativeRuleImplementation,
  data: unknown,
  options: RunOptions = {},
): { native: string[]; redocly: string[] } => ({
  native: runNative(implementation, data, { ...options, profile: "native" }),
  redocly: runNative(implementation, data, { ...options, profile: "redocly" }),
})

/** A small OpenAPI document of a version (`2.0`, `3.0.3`, `3.1.0`, `3.2.0`) with the given members. */
export const openapi = (version: string, members: Record<string, unknown> = {}): Record<string, unknown> =>
  version === "2.0"
    ? { swagger: "2.0", info: { title: "t", version: "1" }, paths: {}, ...members }
    : { openapi: version, info: { title: "t", version: "1" }, paths: {}, ...members }
