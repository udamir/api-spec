// The configuration files of the tools as discovery finds them in a directory: one list, read by the linter (which runs
// the files of the tools that lint on discovery) and by the converter (which reads every kind). A kind is found by its
// patterns in priority order: the first pattern that some name matches, and of its matches the first name in
// code-point order, so the choice does not depend on the file system's listing order.

import { codePointCompare } from "../core/index.ts"
import type { ToolId } from "./contract.ts"

/** One kind of tool configuration file. */
export interface ToolFileKind {
  readonly tool: ToolId
  /** The names of the kind, by priority. */
  readonly patterns: readonly RegExp[]
  /** True when the linter runs the file found (without a native configuration); else only the converter reads it. */
  readonly runs: boolean
}

/** The kinds, in discovery order. */
export const TOOL_FILES: readonly ToolFileKind[] = [
  { tool: "spectral", patterns: [/^\.?spectral\.(?:ya?ml|json|[cm]?[jt]s)$/], runs: true },
  { tool: "redocly", patterns: [/^redocly\.yaml$/], runs: true },
  {
    tool: "graphql-eslint",
    patterns: [/^eslint\.config\.[cm]?[jt]s$/, /^\.eslintrc(?:\.(?:json|ya?ml|c?js))?$/],
    runs: false,
  },
  { tool: "buf", patterns: [/^buf\.yaml$/], runs: false },
]

/** The first name of a kind among `names` (sorted); undefined when none matches. */
const firstOf = (kind: ToolFileKind, names: readonly string[]): string | undefined => {
  for (const pattern of kind.patterns) {
    const found = names.find((name) => pattern.test(name))
    if (found !== undefined) return found
  }
  return undefined
}

/**
 * The tool configuration files among the names of a directory, one per kind in discovery order: `run` the kinds the
 * linter runs, `all` every kind; with `tool`, only that tool's kinds.
 */
export const toolFilesOf = (names: readonly string[], kinds: "run" | "all", tool?: ToolId): string[] => {
  const sorted = [...names].sort(codePointCompare)
  return TOOL_FILES.filter(
    (kind) => (kinds === "all" || kind.runs) && (tool === undefined || kind.tool === tool),
  ).flatMap((kind) => firstOf(kind, sorted) ?? [])
}

/** The kind of a file name among the discovered kinds; undefined for any other name. */
export const toolOfDiscoveredName = (name: string): ToolId | undefined =>
  TOOL_FILES.find((kind) => kind.patterns.some((pattern) => pattern.test(name)))?.tool
