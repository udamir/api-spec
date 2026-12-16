// Reading an ignore file: a YAML mapping of documents to rules to lists of JSON Pointers (RFC 6901) in URI fragment form
// (RFC 3986: `#/paths/~1pets`, `#` for the root). A document is a path relative to the ignore file's directory or an
// absolute URL. What is not of that shape is left out with a note naming its line; a syntax error leaves the file
// without entries.

import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { parseDocument, type YamlDocument } from "@api-spec/yaml"
import { fromPointer, isPlainObject, toPointer, type JsonPath } from "../../core/index.ts"
import type { IgnoreEntry, IgnoreFile } from "./types.ts"

/** A URI with a scheme (RFC 3986 §3.1); two letters at least, so a Windows drive (`C:`) stays a path. */
const SCHEME = /^[a-z][a-z0-9+.-]+:/i

/** A percent sign not followed by two hexadecimal digits (RFC 3986 §2.1). */
const BAD_ESCAPE = /%(?![0-9a-f]{2})/i

/** The source a document key names: a file URL as its path, another URL as written, a path resolved against `directory`. */
export const sourceOf = (directory: string, file: string): string => {
  if (!SCHEME.test(file)) return resolve(directory, file)
  return /^file:/i.test(file) ? fileURLToPath(file) : file
}

/** Why `pointer` is not a JSON Pointer in URI fragment form; undefined when it is one. */
export const pointerProblem = (pointer: string): string | undefined => {
  if (!pointer.startsWith("#")) return "is not a URI fragment ('#/…', '#' for the root)"
  const body = pointer.slice(1)
  if (body !== "" && !body.startsWith("/")) return "is not a JSON Pointer: it must start with '#/' ('#' for the root)"
  if (BAD_ESCAPE.test(body)) return "has a '%' that does not start a percent-encoded octet"
  try {
    decodeURIComponent(body)
  } catch {
    return "has percent-encoded octets that are not UTF-8"
  }
  if (/~(?![01])/.test(decodeURIComponent(body))) return "has a '~' that is not '~0' or '~1'"
  return undefined
}

/** The key of an entry: equal for entries that suppress the same results, whatever their spelling. */
export const entryKey = (ignoreFile: string, source: string, rule: string, path: JsonPath): string =>
  JSON.stringify([ignoreFile, source, rule, toPointer(path)])

class Reader {
  readonly entries: IgnoreEntry[] = []
  readonly notes: string[] = []
  readonly #keys = new Set<string>()
  readonly file: string
  readonly document: YamlDocument

  constructor(file: string, document: YamlDocument) {
    this.file = file
    this.document = document
  }

  /** A note about the node at `path`, with its line. */
  note(path: readonly (string | number)[], message: string): void {
    /* v8 ignore next -- every path noted is one of the document's own nodes, so it has a span */
    const line = this.document.locate(path)?.line ?? 0
    this.notes.push(`line ${String(line)}: ${message}`)
  }

  read(): void {
    const data = this.document.data
    if (data === null || data === undefined) return
    if (!isPlainObject(data)) {
      this.note([], "not a mapping of documents to rules")
      return
    }
    const directory = dirname(this.file)
    for (const [file, rules] of Object.entries(data)) {
      if (!isPlainObject(rules)) {
        this.note([file], `${JSON.stringify(file)}: not a mapping of rules to pointers`)
        continue
      }
      const source = sourceOf(directory, file)
      for (const [rule, pointers] of Object.entries(rules)) this.#rule(file, source, rule, pointers)
    }
  }

  #rule(file: string, source: string, rule: string, pointers: unknown): void {
    if (rule === "") {
      this.note([file, rule], `${JSON.stringify(file)}: a rule without a name`)
      return
    }
    if (!Array.isArray(pointers)) {
      this.note([file, rule], `${JSON.stringify(file)} ${rule}: not a list of pointers`)
      return
    }
    pointers.forEach((pointer: unknown, index) => {
      const problem = typeof pointer === "string" ? pointerProblem(pointer) : "is not a string"
      if (problem !== undefined) {
        this.note([file, rule, index], `${JSON.stringify(file)} ${rule}: pointer ${JSON.stringify(pointer)} ${problem}`)
        return
      }
      this.#add(file, source, rule, String(pointer))
    })
  }

  #add(file: string, source: string, rule: string, pointer: string): void {
    const path = fromPointer(pointer)
    const key = entryKey(this.file, source, rule, path)
    if (this.#keys.has(key)) return
    this.#keys.add(key)
    this.entries.push({
      ignoreFile: this.file,
      file,
      source,
      rule,
      pointer,
      suppression: { source, path, rules: [rule] },
    })
  }
}

/** The ignore file `file` of text `text`: its entries (each distinct entry once) and what could not be read. */
export const readIgnoreFile = (file: string, text: string): IgnoreFile => {
  const document = parseDocument(text)
  const [error] = document.errors
  if (error !== undefined)
    return { file, entries: [], notes: [`line ${String(error.span.line)}: not read: ${error.message}`] }
  const reader = new Reader(file, document)
  reader.read()
  return { file, entries: reader.entries, notes: reader.notes }
}
