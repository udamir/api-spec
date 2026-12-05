// Test support for the tree ports of the native API rules (stage T1, imported by the tests only): runs the port an IR
// rule carries (`NativeRule.tree`) on the tree engine's walk of a document and lists its reports in the format of
// `native-api-support.ts`, so every rule test checks the port against the v1 rule.

import type { JsonPath, NativeRule, WrittenReference } from "@aspec/lint-core"
import { Sink, adaptNative, runTree } from "@aspec/lint-engine/tree"
import { builtinTree } from "@aspec/lint-kinds"
import { detectFormats, treeKey } from "@aspec/lint-model"

const pointer = (path: JsonPath): string => path.map((segment) => `/${String(segment)}`).join("")

/** The reports of a rule's port on `data` as `[file#]pointer[@key] message[ from pointer][ !forced severity]` lines. */
export const runPort = (
  rule: NativeRule,
  data: unknown,
  written: Readonly<Record<string, WrittenReference>> | undefined,
): string[] => {
  const sink = new Sink()
  runTree({
    rules: [adaptNative(rule)],
    tree: builtinTree(treeKey(detectFormats(data))),
    root: data,
    sink,
    sinkTree: "model-raw",
    writtenRef: (path) => written?.[pointer(path)]?.ref,
  })
  return sink.results.map(({ path, message, extras }) => {
    const location = extras?.location
    const at = location === undefined ? pointer(path) : `${String(location.source)}#${pointer(location.path)}`
    const from = extras?.from === undefined ? "" : ` from ${pointer(extras.from.path)}`
    const severity = extras?.severity === undefined ? "" : ` !${String(extras.severity)}`
    return `${at}${extras?.onKey === true ? "@key" : ""} ${message}${from}${severity}`
  })
}
