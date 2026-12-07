// buf images (`buf build -o image.json` or a binary image) through the descriptor-set input of the ProtoAPI
// builder. Locations and directives come from the image's source code info; binary images need `@bufbuild/protobuf`
// (optional, lazy).

import { join } from "node:path"
import { codePointCompare, getArray, getProp, getString, isObject, itemAt } from "@api-spec/lint-core"
import type { JsonObject } from "@api-spec/lint-core"
import type { BuildResult, ImportsMode } from "protoapi"
import { collectDirectives, commentRules, stripDirectiveLines } from "./directives.ts"
import type { CommentRules } from "./directives.ts"
import { protoDocument } from "./document.ts"
import type { ProtoDocument } from "./document.ts"

export interface BufImageInput {
  /** The image: JSON text, or bytes (JSON or binary). */
  readonly data: string | Uint8Array
  /** Directory the image's file names are relative to: locations then name real files. */
  readonly root?: string
  readonly imports?: ImportsMode
  /** Whether `buf:lint:ignore` comments apply (default true). */
  readonly allowCommentIgnores?: boolean
}

/** What this adapter reads of each file of an image. */
interface ImageFile {
  readonly name: string
  readonly isImport: boolean
  readonly comments: Map<string, CommentRules>
}

const member = (object: unknown, camel: string, snake: string): unknown =>
  getProp(object, camel) ?? getProp(object, snake)

const commentsOf = (sourceCodeInfo: unknown): Map<string, CommentRules> => {
  const out = new Map<string, CommentRules>()
  const locations = getArray(isObject(sourceCodeInfo) ? sourceCodeInfo : undefined, "location") ?? []
  for (const location of locations) {
    const comment = member(location, "leadingComments", "leading_comments")
    const span = getProp(location, "span")
    if (typeof comment !== "string" || !Array.isArray(span)) continue
    const rules = commentRules(comment)
    if (rules.buf.length + rules.own.length > 0) out.set(`${String(span[0])}:${String(span[1])}`, rules)
  }
  return out
}

/** The files of a ProtoJSON image (camelCase or snake_case members). */
const jsonFiles = (files: readonly JsonObject[]): ImageFile[] =>
  files.map((file) => ({
    name: getString(file, "name") ?? "",
    isImport: member(member(file, "bufExtension", "buf_extension"), "isImport", "is_import") === true,
    comments: commentsOf(member(file, "sourceCodeInfo", "source_code_info")),
  }))

/** A base-128 varint at `at`, and the offset after it (reading stops at the end of the bytes). */
const varint = (bytes: Uint8Array, at: number): [number, number] => {
  let value = 0
  let shift = 0
  let next = at
  while (next < bytes.length) {
    const byte = itemAt(bytes, next++)
    value += (byte & 0x7f) * 2 ** shift
    shift += 7
    if (byte < 0x80) break
  }
  return [value, next]
}

/** Offset after a field value of `wireType` at `at`; -1 for a wire type this reader does not skip. */
const skipValue = (bytes: Uint8Array, at: number, wireType: number): number => {
  if (wireType === 0) return varint(bytes, at)[1]
  if (wireType === 2) {
    const [length, next] = varint(bytes, at)
    return next + length
  }
  return wireType === 1 ? at + 8 : wireType === 5 ? at + 4 : -1
}

/** `is_import` (field 1) of buf's `ImageFileExtension`, stored as the unknown field 8042 (with its length prefix). */
export const isImportExtension = (
  unknown: readonly { readonly no: number; readonly data: Uint8Array }[] | undefined,
): boolean => {
  const data = unknown?.find((field) => field.no === 8042)?.data
  if (data === undefined || data.length === 0) return false
  const [length, start] = varint(data, 0)
  for (let at = start; at >= 0 && at < Math.min(start + length, data.length);) {
    const [tag, next] = varint(data, at)
    if (tag === 0x08) return varint(data, next)[0] === 1
    at = skipValue(data, next, tag & 7)
  }
  return false
}

/** The files of a binary image, decoded with `@bufbuild/protobuf`; empty when it is not installed. */
const binaryFiles = async (bytes: Uint8Array): Promise<ImageFile[]> => {
  try {
    const { fromBinary } = await import("@bufbuild/protobuf")
    const { FileDescriptorSetSchema } = await import("@bufbuild/protobuf/wkt")
    return fromBinary(FileDescriptorSetSchema, bytes).file.map((file) => ({
      name: file.name,
      isImport: isImportExtension(file.$unknown),
      comments: commentsOf({
        location: (file.sourceCodeInfo?.location ?? []).map((location) => ({
          span: location.span,
          leadingComments: location.leadingComments,
        })),
      }),
    }))
  } catch {
    return []
  }
}

/** The JSON text of an image, or its bytes when it is binary. */
const decode = (data: string | Uint8Array): { readonly text: string } | { readonly bytes: Uint8Array } => {
  if (typeof data === "string") return { text: data }
  const head = new TextDecoder().decode(data.subarray(0, 64))
  return /^\s*\{/.test(head) ? { text: new TextDecoder().decode(data) } : { bytes: data }
}

const build = async (input: BufImageInput): Promise<{ result: BuildResult; files: ImageFile[] }> => {
  const protoapi = await import("protoapi")
  const options = { imports: input.imports ?? "user" }
  const decoded = decode(input.data)
  if ("text" in decoded) {
    const parsed: unknown = JSON.parse(decoded.text)
    const file = (getArray(parsed, "file") ?? []).filter(isObject)
    return { result: protoapi.buildFromDescriptorSet({ file }, options), files: jsonFiles(file) }
  }
  return {
    result: await protoapi.buildFromDescriptorSetBinary(decoded.bytes, options),
    files: await binaryFiles(decoded.bytes),
  }
}

/** Builds the ProtoAPI document of a buf image; its own files are those buf did not mark as imports. */
export const loadBufImage = async (input: BufImageInput): Promise<ProtoDocument> => {
  const { result, files: imageFiles } = await build(input)
  const own = imageFiles
    .filter((file) => !file.isImport)
    .map((file) => file.name)
    .sort(codePointCompare)
  const files = new Map(
    imageFiles.map((file) => [file.name, input.root === undefined ? file.name : join(input.root, file.name)]),
  )
  const comments = new Map(
    imageFiles.filter((file) => !file.isImport && file.comments.size > 0).map((file) => [file.name, file.comments]),
  )
  const allowBuf = input.allowCommentIgnores ?? true
  const directives = collectDirectives({ comments, sourceMap: result.sourceMap, allowBuf, document: result.document })
  stripDirectiveLines(result.document)
  return protoDocument({ result, sourceMap: result.sourceMap, files, own: new Set(own), lint: undefined, directives })
}
