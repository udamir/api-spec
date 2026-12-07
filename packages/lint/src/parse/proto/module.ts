// Building one ProtoAPI document per `.proto` module (the builder is loaded on first use, design P7).

import { join } from "node:path"
import { codePointCompare, AspecLintError } from "../../core/index.ts"
import type { ImportsMode } from "protoapi"
import { collectDirectives, directiveComments, stripDirectiveLines } from "./directives.ts"
import type { CommentRules } from "./directives.ts"
import { protoDocument } from "./document.ts"
import type { ProtoDocument } from "./document.ts"
import { isInside, nodeProtoIO, relativePosix, tryReadFile } from "./io.ts"
import type { ProtoIO } from "./io.ts"
import { findProtoModules } from "./modules.ts"
import type { ProtoModule } from "./modules.ts"
import { loadInChunks } from "./parallel.ts"
import type { ChunkOptions } from "./parallel.ts"

export interface LoadProtoOptions extends ChunkOptions {
  readonly io?: ProtoIO
  /** What protoapi emits of imported files (default `user`: own and imported user files in full). */
  readonly imports?: ImportsMode
}

/** The import path of an own file: relative to the deepest root that contains it. */
export const importPathOf = (file: string, roots: readonly string[]): string => {
  const containing = roots.filter((root) => isInside(file, root)).sort((a, b) => b.length - a.length)
  return relativePosix(containing[0] ?? join(file, ".."), file)
}

const readOwn = async (io: ProtoIO, module: ProtoModule) => {
  const sources: Record<string, string> = {}
  const files = new Map<string, string>()
  for (const file of module.files) {
    const text = await tryReadFile(io, file)
    if (text === undefined) throw new AspecLintError("document-unreadable", `Cannot read ${file}`)
    const importPath = importPathOf(file, module.roots)
    sources[importPath] = text
    files.set(importPath, file)
  }
  return { sources, files }
}

const searchedOf = (module: ProtoModule): string[] => [...new Set([...module.roots, ...module.importPaths])]

/**
 * Builds the ProtoAPI document of a module: its own files are the entries, imports are read from its roots and the
 * other modules of its workspace (then protoapi's bundle). Locations use `tabWidth: 1`, so columns are UTF-16 offsets.
 * A large module is built in chunks in worker threads (`workers`), to the same document.
 */
export const loadProtoModule = async (module: ProtoModule, options: LoadProtoOptions = {}): Promise<ProtoDocument> => {
  const own = module.files.map((file) => [importPathOf(file, module.roots), file] as const)
  own.sort((a, b) => codePointCompare(a[0], b[0]))
  const merged = await loadInChunks({ own, searched: searchedOf(module), lint: module.lint }, options)
  if (merged !== undefined) return merged
  const io = options.io ?? nodeProtoIO
  const { sources, files } = await readOwn(io, module)
  const searched = searchedOf(module)
  const loader = async (importPath: string): Promise<string | undefined> => {
    for (const root of searched) {
      const path = join(root, importPath)
      const text = await tryReadFile(io, path)
      if (text === undefined) continue
      files.set(importPath, path)
      return text
    }
    return undefined
  }
  const { buildFromProtoAsync } = await import("protoapi")
  const entry = Object.keys(sources).sort(codePointCompare)
  const result = await buildFromProtoAsync(sources, { entry, loader, imports: options.imports ?? "user", tabWidth: 1 })
  const comments = new Map<string, Map<string, CommentRules>>()
  for (const [importPath, text] of Object.entries(sources)) {
    const found = directiveComments(text)
    if (found.size > 0) comments.set(importPath, found)
  }
  const allowBuf = module.lint?.allowCommentIgnores ?? true
  const directives = collectDirectives({ comments, sourceMap: result.sourceMap, allowBuf, document: result.document })
  stripDirectiveLines(result.document)
  return protoDocument({
    result,
    sourceMap: result.sourceMap,
    files,
    own: new Set(entry),
    lint: module.lint,
    directives,
  })
}

/** The ProtoAPI documents of every module of an input (a directory, or `.proto` files and directories), in order. */
export const loadProtoModules = async (
  input: string | readonly string[],
  options: LoadProtoOptions = {},
): Promise<ProtoDocument[]> => {
  const documents: ProtoDocument[] = []
  for (const module of await findProtoModules(input, options.io)) documents.push(await loadProtoModule(module, options))
  return documents
}
