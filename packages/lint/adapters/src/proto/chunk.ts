// One chunk of a module built on its own (in a worker thread, `chunk-worker.ts`): a contiguous run of the module's own
// files are the entries, everything they import is read as for the whole module. Own files of other chunks that
// the builder also bundles are passed as bundle overrides, so they win over the bundled copy as they do when they are
// entries. What the chunk returns is what only it can tell: the elements, source-map entries and issues of its entries
// and of files outside the module (bundled and context files, which every chunk may see), its comment directives, the
// files it read and its load order.

import { join } from "node:path"
import { getObject, getString } from "@api-spec/lint-core"
import type { JsonObject, SuppressionDirective } from "@api-spec/lint-core"
import type { BuildIssue, BuildResult, ImportsMode, Location as ProtoLocation } from "protoapi"
import type * as ProtoapiModule from "protoapi"
import { collectDirectives, directiveComments, stripDirectiveLines } from "./directives.ts"
import type { CommentRules } from "./directives.ts"
import { nodeProtoIO, tryReadFile } from "./io.ts"
import type { ProtoIO } from "./io.ts"
import { documentImports, loadOrder } from "./load-order.ts"
import { packSourceMap } from "./packed-map.ts"
import type { PackedSourceMap } from "./packed-map.ts"

export interface ChunkInput {
  /** Import paths of the chunk's entries, in build order. */
  readonly entry: readonly string[]
  /** Every own file of the module: import path and the file it is read from. */
  readonly own: readonly (readonly [string, string])[]
  /** Directories imports are read from, in order. */
  readonly searched: readonly string[]
  readonly imports: ImportsMode
  readonly allowBuf: boolean
}

export interface ChunkOutput {
  readonly document: JsonObject
  readonly issues: readonly BuildIssue[]
  readonly sourceMap: PackedSourceMap
  /** Import path → file read, for every import read from a directory. */
  readonly read: readonly (readonly [string, string])[]
  readonly directives: readonly SuppressionDirective[]
  /** Every file the chunk's build loaded, in load order (`load-order.ts`). */
  readonly order: readonly string[]
}

type Protoapi = typeof ProtoapiModule

const SECTIONS: readonly (readonly string[])[] = [
  ["services"],
  ["components", "messages"],
  ["components", "enums"],
  ["components", "extensions"],
]

/** Keeps the members of `container` whose file `keep` accepts (`file` of an element, the key of a file). */
const filterSection = (container: JsonObject | undefined, keep: (file: string) => boolean, byKey: boolean): void => {
  if (container === undefined) return
  for (const [key, value] of Object.entries(container)) {
    const file = byKey ? key : getString(value, "file")
    if (file !== undefined && !keep(file)) Reflect.deleteProperty(container, key)
  }
}

const filterDocument = (document: JsonObject, keep: (file: string) => boolean): void => {
  filterSection(getObject(document, "files"), keep, true)
  for (const [first = "", second] of SECTIONS) {
    const container = second === undefined ? getObject(document, first) : getObject(getObject(document, first), second)
    filterSection(container, keep, false)
  }
}

interface Texts {
  readonly sources: Record<string, string>
  /** Own files of other chunks that the bundle also has. */
  readonly overrides: Record<string, string>
  /** Imports read through the loader: import path → text. */
  readonly loaded: Map<string, string>
  readonly read: [string, string][]
}

const readTexts = async (io: ProtoIO, input: ChunkInput, bundled: Readonly<Record<string, string>>): Promise<Texts> => {
  const mine = new Set(input.entry)
  const texts: Texts = { sources: {}, overrides: {}, loaded: new Map(), read: [] }
  for (const [importPath, file] of input.own) {
    if (mine.has(importPath)) texts.sources[importPath] = await io.readFile(file)
    else if (Object.hasOwn(bundled, importPath)) texts.overrides[importPath] = await io.readFile(file)
  }
  return texts
}

const loaderOf =
  (io: ProtoIO, input: ChunkInput, texts: Texts) =>
  async (importPath: string): Promise<string | undefined> => {
    for (const root of input.searched) {
      const path = join(root, importPath)
      const text = await tryReadFile(io, path)
      if (text === undefined) continue
      texts.read.push([importPath, path])
      texts.loaded.set(importPath, text)
      return text
    }
    return undefined
  }

/** The import paths of a text (adjacent string literals joined, as protoc does). */
const textImports = (protoapi: Protoapi, text: string): string[] =>
  protoapi
    .parseProto(text)
    .ast.statements.flatMap((statement) =>
      statement.type === "import" ? [statement.strLit.tokens.map((token) => token.text.slice(1, -1)).join("")] : [],
    )

/** The load order: files the document lists, else the text protoapi resolved (bundle, then loader). */
const orderOf = (protoapi: Protoapi, input: ChunkInput, texts: Texts, document: JsonObject): string[] => {
  const textOf = (file: string): string | undefined =>
    texts.overrides[file] ?? protoapi.bundledFiles[file] ?? texts.loaded.get(file)
  const importsOf = documentImports(document, (file) => {
    const text = textOf(file)
    return text === undefined ? undefined : textImports(protoapi, text)
  })
  return loadOrder(input.entry, importsOf)
}

const directivesOf = (
  sources: Record<string, string>,
  result: BuildResult,
  allowBuf: boolean,
): SuppressionDirective[] => {
  const comments = new Map<string, Map<string, CommentRules>>()
  for (const [importPath, text] of Object.entries(sources)) {
    const found = directiveComments(text)
    if (found.size > 0) comments.set(importPath, found)
  }
  return collectDirectives({ comments, sourceMap: result.sourceMap, allowBuf, document: result.document })
}

/** Builds one chunk. `io` reads the files (the file system in a worker). */
export const buildChunk = async (input: ChunkInput, io: ProtoIO = nodeProtoIO): Promise<ChunkOutput> => {
  const protoapi = await import("protoapi")
  const texts = await readTexts(io, input, protoapi.bundledFiles)
  const result = await protoapi.buildFromProtoAsync(texts.sources, {
    entry: [...input.entry],
    loader: loaderOf(io, input, texts),
    imports: input.imports,
    tabWidth: 1,
    bundle: texts.overrides,
  })
  const directives = directivesOf(texts.sources, result, input.allowBuf)
  stripDirectiveLines(result.document)
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a ProtoAPI document is a JSON object
  const document = result.document as unknown as JsonObject
  const order = orderOf(protoapi, input, texts, document)
  const mine = new Set(input.entry)
  const others = new Set(input.own.flatMap(([importPath]) => (mine.has(importPath) ? [] : [importPath])))
  const keep = (file: string): boolean => !others.has(file)
  filterDocument(document, keep)
  const entries = Object.entries(result.sourceMap).filter(([, location]: [string, ProtoLocation]) =>
    keep(location.file),
  )
  return {
    document,
    issues: result.issues.filter((issue) => issue.file === undefined || keep(issue.file)),
    sourceMap: packSourceMap(entries),
    read: texts.read,
    directives,
    order,
  }
}
