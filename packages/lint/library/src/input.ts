// What `lint` reads: a JSON or YAML document (one unit), a GraphQL schema (`.graphql`, `.gql`, `.graphqls`, or SDL
// text: one GraphAPI unit), `.proto` files, a `buf.yaml` or a directory (one unit per protobuf module), text, or a
// document parsed by the host.

import { readFile, stat } from "node:fs/promises"
import { availableParallelism } from "node:os"
import { basename, dirname, extname, resolve } from "node:path"
import { errorMessage, AspecLintError, type ParsedDocument } from "@api-spec/lint-core"
import {
  isGraphqlSource,
  loadProtoModules,
  looksLikeSdl,
  parseGraphql,
  type ProtoDocument,
} from "@api-spec/lint-adapters"
import { parseText } from "./inline-ignore.ts"
import type { AnyInput, LintOptions } from "./types.ts"

/** One API unit: an entry document, or the document of one protobuf module. */
export interface Unit {
  readonly document: ParsedDocument
  /** Set for a protobuf module. */
  readonly proto: ProtoDocument | undefined
}

/** True for the document of a protobuf module (`@api-spec/lint-adapters` `ProtoDocument`). */
export const isProtoDocument = (document: ParsedDocument): document is ProtoDocument =>
  "ownFiles" in document && "sourceMap" in document

export const unitOf = (document: ParsedDocument): Unit => ({
  document,
  proto: isProtoDocument(document) ? document : undefined,
})

const BUF_FILES = new Set(["buf.yaml", "buf.work.yaml"])

/** True for a path linted as protobuf: a `.proto` file or a buf configuration file. */
export const isProtoPath = (path: string): boolean => extname(path) === ".proto" || BUF_FILES.has(basename(path))

const unreadable = (error: unknown): AspecLintError =>
  new AspecLintError("document-unreadable", errorMessage(error), { cause: error })

/**
 * Threads beyond which building one protobuf module gets no faster (googleapis, 7,466 files: 8 threads 3.3 s, 10 and 15
 * threads 3.4–3.5 s): this thread merges and receives the chunks alone.
 */
export const MAX_PROTO_WORKERS = 8

/** Threads that may build one protobuf module: `workers`; for `"auto"` every core up to `MAX_PROTO_WORKERS`. */
export const protoWorkers = (option: LintOptions["workers"], parallelism = availableParallelism()): number =>
  option === "auto" ? Math.min(parallelism, MAX_PROTO_WORKERS) : (option ?? 1)

/** The protobuf modules of `.proto` files, directories, and the directories of buf configuration files. */
export const protoUnits = async (paths: readonly string[], options: LintOptions = {}): Promise<Unit[]> => {
  const inputs = paths.map((path) => (BUF_FILES.has(basename(path)) ? dirname(path) : path))
  try {
    return (await loadProtoModules(inputs, { workers: protoWorkers(options.workers) })).map(unitOf)
  } catch (error) {
    throw unreadable(error)
  }
}

/** Reads a document file as text. */
export const readText = async (file: string, encoding: BufferEncoding = "utf8"): Promise<string> => {
  try {
    return await readFile(file, encoding)
  } catch (error) {
    throw unreadable(error)
  }
}

const readPath = async (path: string, options: LintOptions): Promise<Unit[]> => {
  const file = resolve(options.cwd ?? process.cwd(), path)
  let directory: boolean
  try {
    directory = (await stat(file)).isDirectory()
  } catch (error) {
    throw unreadable(error)
  }
  if (directory || isProtoPath(file)) return protoUnits([file], options)
  const text = await readText(file, options.encoding)
  return [unitOf(isGraphqlSource(file) ? await parseGraphql(text, file) : parseText(text, file))]
}

const JSON_OR_YAML = /\.(?:json|ya?ml)$/i

/**
 * Text as a unit: GraphQL SDL (by its source name, or by its first definition when the source is not named as JSON or
 * YAML), else a JSON or YAML document.
 */
const textUnits = async (text: string, source: string | null): Promise<Unit[]> =>
  isGraphqlSource(source) || (!JSON_OR_YAML.test(source ?? "") && looksLikeSdl(text))
    ? [unitOf(await parseGraphql(text, source))]
    : [unitOf(parseText(text, source))]

/** The absolute path of an input named by its path (`"file"`, `{ file }`); undefined for any other input. */
export const inputPath = (input: AnyInput, options: LintOptions): string | undefined => {
  const path = typeof input === "string" ? input : "file" in input ? input.file : undefined
  return path === undefined ? undefined : resolve(options.cwd ?? process.cwd(), path)
}

/** The absolute path of an input whose results can be cached: a JSON or YAML document named by its path. */
export const cachedPath = (input: AnyInput, options: LintOptions): string | undefined => {
  const file = inputPath(input, options)
  return file === undefined || isProtoPath(file) || isGraphqlSource(file) ? undefined : file
}

/** The units of an input, in order. */
export const readInput = (input: AnyInput, options: LintOptions): Promise<Unit[]> => {
  if (typeof input === "string") return readPath(input, options)
  if ("file" in input) return readPath(input.file, options)
  if ("proto" in input)
    return protoUnits(
      input.proto.map((path) => resolve(options.cwd ?? process.cwd(), path)),
      options,
    )
  if ("text" in input) return textUnits(input.text, input.source ?? null)
  return Promise.resolve([unitOf(input.document)])
}
