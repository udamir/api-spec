// Test support: in-memory documents and files for unit tests (no parser, deterministic locations).

import { getPath, range, type JsonPath, type LintResult, type ParsedDocument } from "../../src/core/index.ts"
import type { BundleOptions } from "../../src/resolve/index.ts"

export interface MemoryOptions {
  readonly hasRefs?: boolean
  /** Report key order (reversed, so that it is observable); default true. */
  readonly keyOrder?: boolean
  readonly diagnostics?: readonly LintResult[]
  readonly directives?: ParsedDocument["directives"]
}

const depthOf = (data: unknown, path: JsonPath): number => {
  let depth = 0
  while (depth < path.length && getPath(data, path.slice(0, depth + 1)) !== undefined) depth++
  return depth
}

/** A parsed document whose range for a path is `depth:0-depth:length` of the deepest existing node. */
export const memoryDocument = (source: string | null, data: unknown, options: MemoryOptions = {}): ParsedDocument => ({
  source,
  data,
  diagnostics: options.diagnostics ?? [],
  index: { hasRefs: options.hasRefs ?? JSON.stringify(data ?? null).includes('"$ref"') },
  locate: (path, closest) => {
    const depth = depthOf(data, path)
    if (depth < path.length && !closest) return undefined
    return { source, range: range(depth, 0, depth, path.length) }
  },
  ...(options.keyOrder === false
    ? {}
    : {
        keyOrder: (path: JsonPath) => {
          const node = getPath(data, path)
          return node !== null && typeof node === "object" ? Object.keys(node).toReversed() : undefined
        },
      }),
  ...(options.directives === undefined ? {} : { directives: options.directives }),
})

export const parserDiagnostic = (source: string, message: string): LintResult => ({
  code: "parser",
  message,
  path: [],
  severity: 0,
  source,
  range: range(0, 0, 0, 1),
})

/** Bundle options over in-memory files (JSON text); a missing file rejects like `fs.readFile`. */
export const memoryFiles = (
  files: Readonly<Record<string, unknown>>,
  extra: Partial<BundleOptions> = {},
): BundleOptions & { reads: string[] } => {
  const reads: string[] = []
  return {
    reads,
    readFile: async (uri) => {
      reads.push(uri)
      if (!Object.hasOwn(files, uri)) throw new Error(`ENOENT: no such file or directory, open '${uri}'`)
      const content = files[uri]
      return typeof content === "string" ? content : JSON.stringify(content)
    },
    parse: (text, uri) => memoryDocument(uri, text.startsWith("!") ? text : JSON.parse(text)),
    ...extra,
  }
}
