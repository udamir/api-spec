// A ProtoAPI build as a ParsedDocument: locations through the build's source map (0-based, exclusive end), build
// issues as diagnostics, the module's own files (review Q21) and comment directives.

import { codePointCompare, escapePointerToken, getObject, itemAt, toPointer } from "@api-spec/lint-core"
import type {
  JsonPath,
  Segment,
  LintResult,
  Location,
  ParsedDocument,
  Range,
  SeverityNumber,
  SuppressionDirective,
} from "@api-spec/lint-core"
import type { BuildIssue, BuildIssueCode, Location as ProtoLocation, SourceMap } from "protoapi"
import type { BufLintConfig } from "./buf-config.ts"
import { pointerPath } from "./directives.ts"
import { HASH_SEED, hashOn, lookupPacked, unpackSourceMaps } from "./packed-map.ts"
import type { PackedSourceMap } from "./packed-map.ts"

/** A ProtoAPI document of one module or image. */
export interface ProtoDocument extends ParsedDocument {
  /** protoapi's source map: pointer → `{ file, start, end }`, `file` being the import path. */
  readonly sourceMap: SourceMap
  readonly issues: readonly BuildIssue[]
  /** Import path → the file it was read from; bundled files are absent (their `source` is the import path). */
  readonly files: ReadonlyMap<string, string>
  /** The module's own files (as `Location.source` names them), sorted: only these are linted (review Q21). */
  readonly ownFiles: readonly string[]
  /** True for a result source in one of the module's own files. */
  isOwnSource(source: string | null | undefined): boolean
  /** The lint section of the module's `buf.yaml`. */
  readonly lint: BufLintConfig | undefined
  readonly directives: readonly SuppressionDirective[]
}

/**
 * Severity of each build issue: an error for what protoc or buf reject, a warning for annotation problems and for what
 * this build cannot check (Spectral reports parser warnings as severity 1 and errors as 0).
 */
const SEVERITY: Readonly<Record<BuildIssueCode, SeverityNumber>> = {
  syntax: 0,
  "missing-import": 0,
  "unresolved-type": 0,
  "unresolved-extendee": 0,
  "unknown-option": 0,
  "invalid-option": 0,
  "invalid-number": 0,
  "duplicate-number": 0,
  "duplicate-name": 0,
  "reserved-conflict": 0,
  "invalid-definition": 0,
  "annotation-conflict": 1,
  "invalid-tag": 1,
  unsupported: 1,
  "no-source-info": 1,
}

const ZERO: Range = { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } }
const FILE_START = { start: { line: 0, column: 0 }, end: { line: 0, column: 0 } }

const toRange = (location: ProtoLocation): Range => ({
  start: { line: location.start.line, character: location.start.column },
  end: { line: location.end.line, character: location.end.column },
})

const STREAM_OWNERS = new Set(["request", "response"])
const TYPE_OWNERS = new Set(["items", "additionalProperties", "propertyNames"])

/** Where a `$ref` leaf reads best: a method's request or response type name, a field's type token (as `locateDiff`). */
const refTarget = (path: JsonPath): JsonPath | undefined => {
  if (path[path.length - 1] !== "$ref") return undefined
  const owner = path.slice(0, -1)
  if (owner[owner.length - 1] === "schema" && STREAM_OWNERS.has(String(owner[owner.length - 2])))
    return owner.slice(0, -1)
  const field = TYPE_OWNERS.has(String(owner[owner.length - 1])) ? owner.slice(0, -1) : owner
  return [...field, "type"]
}

export interface ProtoDocumentInput {
  readonly result: { readonly document: unknown; readonly issues: readonly BuildIssue[] }
  /** The build's source map, or the packed maps of a module built in chunks (`parallel.ts`): looked up in place. */
  readonly sourceMap: SourceMap | readonly PackedSourceMap[]
  readonly files: ReadonlyMap<string, string>
  /** Import paths of the own files. */
  readonly own: ReadonlySet<string>
  readonly lint: BufLintConfig | undefined
  readonly directives: readonly SuppressionDirective[]
}

const hasRefs = (document: unknown): boolean => {
  const services = getObject(document, "services") ?? {}
  if (Object.keys(services).length > 0) return true
  return Object.values(getObject(getObject(document, "components"), "messages") ?? {}).some((message) =>
    Object.values(getObject(message, "properties") ?? {}).some((field) => JSON.stringify(field).includes('"$ref"')),
  )
}

const isPacked = (sourceMap: SourceMap | readonly PackedSourceMap[]): sourceMap is readonly PackedSourceMap[] =>
  Array.isArray(sourceMap)

/**
 * The pointers of paths with their hashes, continued from the segments the last path shares: results come in walk
 * order, so consecutive paths share most of their pointer (`#/components/messages/<name>/properties/…`), which is
 * hashed once.
 */
const pointerTrail = (): ((path: JsonPath) => { readonly pointer: string; readonly hash: number }) => {
  const segments: Segment[] = []
  const pointers = ["#"]
  const hashes = [hashOn(HASH_SEED, "#")]
  const out = { pointer: "#", hash: itemAt(hashes, 0) }
  return (path) => {
    let common = 0
    while (common < path.length && common < segments.length && segments[common] === path[common]) common++
    segments.length = common
    pointers.length = common + 1
    hashes.length = common + 1
    for (let i = common; i < path.length; i++) {
      const segment = itemAt(path, i)
      const token = `/${escapePointerToken(String(segment))}`
      segments.push(segment)
      pointers.push(itemAt(pointers, i) + token)
      hashes.push(hashOn(itemAt(hashes, i), token))
    }
    out.pointer = itemAt(pointers, path.length)
    out.hash = itemAt(hashes, path.length)
    return out
  }
}

/** Looks a path up in the build's source map, or in the packed maps of its chunks. */
const sourceMapLookup = (
  sourceMap: SourceMap | readonly PackedSourceMap[],
): ((path: JsonPath) => ProtoLocation | undefined) => {
  if (!isPacked(sourceMap)) return (path) => sourceMap[`#${toPointer(path)}`]
  const pointerOf = pointerTrail()
  return (path) => {
    const { pointer, hash } = pointerOf(path)
    return lookupPacked(sourceMap, pointer, hash)
  }
}

export const protoDocument = (input: ProtoDocumentInput): ProtoDocument => {
  const { result, files } = input
  const lookup = sourceMapLookup(input.sourceMap)
  const given = input.sourceMap
  let sourceMap: SourceMap | undefined
  const sourceOf = (file: string): string => files.get(file) ?? file
  const ownFiles = [...input.own].map(sourceOf).sort(codePointCompare)
  const ownSet = new Set(ownFiles)
  // a file root is where buf puts annotations without a location: line 1, column 1 (the map's entry starts at `syntax`)
  const entry = (path: JsonPath): ProtoLocation | undefined => {
    const found = lookup(path)
    return found !== undefined && path.length === 2 && path[0] === "files" ? { ...found, ...FILE_START } : found
  }
  const at = (location: ProtoLocation): Location => ({ source: sourceOf(location.file), range: toRange(location) })
  const closestEntry = (path: JsonPath): ProtoLocation | undefined => {
    const target = refTarget(path)
    const direct = target === undefined ? undefined : entry(target)
    if (direct !== undefined) return direct
    for (let length = path.length; length > 0; length--) {
      const found = entry(path.slice(0, length))
      if (found !== undefined) return found
    }
    return undefined
  }
  const diagnostic = (issue: BuildIssue): LintResult => {
    const path = issue.pointer === undefined ? [] : pointerPath(issue.pointer)
    const location = issue.location ?? (path.length > 0 ? closestEntry(path) : undefined)
    const source =
      location === undefined ? (issue.file === undefined ? undefined : sourceOf(issue.file)) : sourceOf(location.file)
    return {
      code: issue.code === "syntax" ? "parser" : "protoapi-build",
      message: issue.message,
      path,
      severity: SEVERITY[issue.code],
      range: location === undefined ? ZERO : toRange(location),
      ...(source === undefined ? {} : { source }),
    }
  }
  return {
    source: ownFiles[0] ?? null,
    data: result.document,
    diagnostics: result.issues.map(diagnostic),
    index: { hasRefs: hasRefs(result.document) },
    get sourceMap(): SourceMap {
      sourceMap ??= isPacked(given) ? unpackSourceMaps(given) : given
      return sourceMap
    },
    issues: result.issues,
    files,
    ownFiles,
    isOwnSource: (source) => source !== null && source !== undefined && ownSet.has(source),
    lint: input.lint,
    directives: input.directives,
    locate(path: JsonPath, closest: boolean): Location | undefined {
      const found = closest ? (entry(path) ?? closestEntry(path)) : entry(path)
      return found === undefined ? undefined : at(found)
    },
  }
}
