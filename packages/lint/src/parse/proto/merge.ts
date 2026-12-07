// The chunks of a module merged into the document one build of the whole module gives, key order included: files in
// the build's order (each entry after its imports, depth first, entries in order), elements by file in that order;
// within an own file in the order of its chunk, within a bundled or context file (whose elements several chunks may
// hold) messages by position and enums and extensions top-level first (the builder's emission order). A module whose
// chunks could disagree with the whole build (a name or extension number declared in files of two chunks, issues that
// depend on files a chunk did not read) gives undefined: it is built in one piece instead.

import { escapePointerToken, getObject, getString, isObject } from "../../core/index.ts"
import type { JsonObject, SuppressionDirective } from "../../core/index.ts"
import type { BuildIssue, BuildIssueCode } from "protoapi"
import type { ChunkOutput } from "./chunk.ts"
import { joinOrders } from "./load-order.ts"
import { lookupPacked } from "./packed-map.ts"
import type { PackedSourceMap } from "./packed-map.ts"

export interface MergedModule {
  readonly document: JsonObject
  readonly issues: readonly BuildIssue[]
  readonly sourceMaps: readonly PackedSourceMap[]
  readonly read: ReadonlyMap<string, string>
  readonly directives: readonly SuppressionDirective[]
}

/** Issues whose message or presence can depend on files outside the chunk. */
const CROSS_FILE: ReadonlySet<BuildIssueCode> = new Set([
  "unresolved-type",
  "unresolved-extendee",
  "unknown-option",
  "duplicate-name",
  "duplicate-number",
])

interface Item {
  readonly key: string
  readonly value: JsonObject
  readonly rank: number
  readonly order: number
}

interface MergeContext {
  readonly outputs: readonly ChunkOutput[]
  /** Own import path → its chunk. */
  readonly owner: ReadonlyMap<string, number>
  readonly files: Readonly<Record<string, JsonObject>>
  readonly rank: ReadonlyMap<string, number>
}

const objects = (value: JsonObject | undefined): [string, JsonObject][] =>
  Object.entries(value ?? {}).filter((entry): entry is [string, JsonObject] => isObject(entry[1]))

const COMPONENTS = ["messages", "enums", "extensions"] as const

type PartName = "files" | "services" | (typeof COMPONENTS)[number]

/** A keyed section of the document: its name, its pointer, how to read it. */
interface Section {
  readonly name: Exclude<PartName, "files">
  readonly pointer: string
  read(document: JsonObject): JsonObject | undefined
}

const SECTIONS: readonly Section[] = [
  { name: "services", pointer: "services", read: (document) => getObject(document, "services") },
  ...COMPONENTS.map((kind) => ({
    name: kind,
    pointer: `components/${kind}`,
    read: (document: JsonObject) => getObject(getObject(document, "components"), kind),
  })),
]

/** Files of every chunk: own files from their chunk, others from the first chunk that has them. */
const mergeFiles = (context: Omit<MergeContext, "files" | "rank">): Record<string, JsonObject> => {
  const out: Record<string, JsonObject> = {}
  context.outputs.forEach((output, i) => {
    for (const [key, value] of objects(getObject(output.document, "files"))) {
      const owner = context.owner.get(key)
      if (owner === undefined ? !Object.hasOwn(out, key) : owner === i) out[key] = value
    }
  })
  return out
}

const NESTED_LAST = 2 ** 40

/** Order within a file that several chunks hold: position; nested enums and extensions after top-level ones. */
const sharedOrder = (
  context: MergeContext,
  map: PackedSourceMap,
  section: Section,
  { key, file }: { readonly key: string; readonly file: string },
): number => {
  const location = lookupPacked([map], `#/${section.pointer}/${escapePointerToken(key)}`)
  const position = location === undefined ? 0 : location.start.line * 2 ** 20 + location.start.column
  if (section.name === "messages") return position
  const pkg = getString(context.files[file], "package") ?? ""
  return (pkg === "" ? key : key.slice(pkg.length + 1)).includes(".") ? NESTED_LAST + position : position
}

/** One section merged and ordered; undefined when an own name is declared in two chunks. */
const mergeSection = (context: MergeContext, section: Section): JsonObject | undefined => {
  const items: Item[] = []
  const owners = new Map<string, number>()
  let conflict = false
  context.outputs.forEach((output, chunk) => {
    let index = 0
    for (const [key, value] of objects(section.read(output.document))) {
      const file = getString(value, "file") ?? ""
      const owner = context.owner.get(file)
      const known = owners.get(key)
      if (known !== undefined) {
        conflict ||= owner !== undefined && known !== chunk
        continue
      }
      owners.set(key, chunk)
      const order = owner === undefined ? sharedOrder(context, output.sourceMap, section, { key, file }) : index++
      items.push({ key, value, rank: context.rank.get(file) ?? Number.MAX_SAFE_INTEGER, order })
    }
  })
  if (conflict) return undefined
  items.sort((a, b) => a.rank - b.rank || a.order - b.order)
  const out: Record<string, unknown> = {}
  for (const item of items) out[item.key] = item.value
  return out
}

const parentOf = (name: string): string => name.slice(0, Math.max(0, name.lastIndexOf(".")))

/** Every package and parent package of the files. */
const packagesOf = (document: JsonObject): Set<string> => {
  const packages = new Set<string>()
  for (const [, file] of objects(getObject(document, "files"))) {
    const parts = (getString(file, "package") ?? "").split(".")
    for (let i = 1; i <= parts.length; i++) packages.add(parts.slice(0, i).join("."))
  }
  return packages
}

/** Every declared name: services, messages, enums, extensions and enum values (siblings of their enum). */
function* declaredNames(document: JsonObject): Generator<string> {
  yield* Object.keys(getObject(document, "services") ?? {})
  const components = getObject(document, "components")
  for (const kind of COMPONENTS) yield* Object.keys(getObject(components, kind) ?? {})
  for (const [key, value] of objects(getObject(components, "enums")))
    for (const name of Object.keys(getObject(value, "values") ?? {})) yield `${parentOf(key)}.${name}`
}

const hasDuplicate = (items: Iterable<string>, taken: ReadonlySet<string>): boolean => {
  const seen = new Set<string>()
  for (const item of items) {
    if (seen.has(item) || taken.has(item)) return true
    seen.add(item)
  }
  return false
}

function* extensionNumbers(document: JsonObject): Generator<string> {
  for (const [, value] of objects(getObject(getObject(document, "components"), "extensions")))
    yield `${getString(value, "extendee") ?? ""}#${String(value["number"])}`
}

/** True when names (types, enum values) or extension numbers of different chunks could clash in one build. */
const crossChunkClash = (document: JsonObject): boolean =>
  hasDuplicate(declaredNames(document), packagesOf(document)) || hasDuplicate(extensionNumbers(document), new Set())

const mergeIssues = (outputs: readonly ChunkOutput[]): BuildIssue[] | undefined => {
  const seen = new Set<string>()
  const out: BuildIssue[] = []
  for (const output of outputs) {
    for (const issue of output.issues) {
      if (CROSS_FILE.has(issue.code)) return undefined
      const id = JSON.stringify(issue)
      if (seen.has(id)) continue
      seen.add(id)
      out.push(issue)
    }
  }
  return out
}

/** The top-level members in the build's order: those of any chunk, `services` only when some chunk has it. */
const assemble = (context: MergeContext, parts: Readonly<Record<PartName, JsonObject>>): JsonObject => {
  const documents = context.outputs.map((output) => output.document)
  const firsts: Record<string, unknown> = {}
  for (const document of documents)
    for (const [key, value] of Object.entries(document)) if (!Object.hasOwn(firsts, key)) firsts[key] = value
  const out: Record<string, unknown> = {}
  for (const key of ["protoapi", "files", "services", "components", ...Object.keys(firsts)]) {
    if (!Object.hasOwn(firsts, key) || Object.hasOwn(out, key)) continue
    if (key === "components") out[key] = componentsOf(documents, parts)
    else out[key] = key === "files" || key === "services" ? parts[key] : firsts[key]
  }
  return out
}

const componentsOf = (documents: readonly JsonObject[], parts: Readonly<Record<PartName, JsonObject>>): JsonObject => {
  const out: Record<string, unknown> = {}
  for (const kind of COMPONENTS)
    if (documents.some((document) => getObject(document, "components")?.[kind] !== undefined)) out[kind] = parts[kind]
  return out
}

const mergeDocument = (context: MergeContext, files: JsonObject): JsonObject | undefined => {
  const parts: Record<PartName, JsonObject> = { files, services: {}, messages: {}, enums: {}, extensions: {} }
  for (const section of SECTIONS) {
    const merged = mergeSection(context, section)
    if (merged === undefined) return undefined
    parts[section.name] = merged
  }
  const document = assemble(context, parts)
  return crossChunkClash(document) ? undefined : document
}

/**
 * Merges the chunks built for `chunks` (import paths, in build order); undefined when the module must be built in one
 * piece.
 */
export const mergeChunks = (
  chunks: readonly (readonly string[])[],
  outputs: readonly ChunkOutput[],
): MergedModule | undefined => {
  const issues = mergeIssues(outputs)
  if (issues === undefined) return undefined
  const owner = new Map<string, number>()
  chunks.forEach((entries, i) => {
    for (const entry of entries) owner.set(entry, i)
  })
  const files = mergeFiles({ outputs, owner })
  const ordered: Record<string, JsonObject> = {}
  for (const file of joinOrders(outputs.map((output) => output.order))) {
    const value = files[file]
    if (value !== undefined) ordered[file] = value
  }
  const rank = new Map(Object.keys(ordered).map((file, i) => [file, i]))
  const document = mergeDocument({ outputs, owner, files, rank }, ordered)
  if (document === undefined) return undefined
  return {
    document,
    issues,
    sourceMaps: outputs.map((output) => output.sourceMap),
    read: new Map(outputs.flatMap((output) => output.read)),
    directives: outputs.flatMap((output) => output.directives),
  }
}
