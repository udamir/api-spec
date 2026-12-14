// The benchmark workload: every `example` and `default` written next to a schema in the corpus's OpenAPI documents
// (a schema object: one with `type`, `properties`, `items` or `allOf` and no `$ref`), the checks an example linter
// makes. Each document keeps its schema dialect: draft 4 for OpenAPI 2.0/3.0, 2020-12 for 3.1 and later.
//
// FAST_LINT_CORPUS: the corpus directory (default `../speclint-poc/corpus/cache` next to the repository).

import { existsSync, readdirSync, readFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { parse } from "yaml"

export const CORPUS =
  process.env["FAST_LINT_CORPUS"] ?? resolve(import.meta.dirname, "../../../../../speclint-poc/corpus/cache")

export type Dialect = "draft4" | "draft2020-12"

export interface Check {
  /** The JSON pointer of the schema in its document. */
  readonly pointer: string
  /** The schema object itself. */
  readonly schema: object
  /** Whether the schema has no `$ref` anywhere below it (a standalone schema). */
  readonly standalone: boolean
  readonly value: unknown
}

export interface Workload {
  readonly file: string
  readonly document: object
  readonly dialect: Dialect
  readonly checks: readonly Check[]
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

const escape = (key: string): string => key.replaceAll("~", "~0").replaceAll("/", "~1")

const SCHEMA_HINTS = ["type", "properties", "items", "allOf"]
const SKIPPED = new Set(["example", "examples", "default"])

const hasRef = (value: unknown): boolean => {
  if (Array.isArray(value)) return value.some(hasRef)
  if (!isObject(value)) return false
  return "$ref" in value || Object.values(value).some(hasRef)
}

const dialectOf = (document: Record<string, unknown>): Dialect => {
  const version = document["openapi"]
  return typeof version === "string" && !version.startsWith("3.0") ? "draft2020-12" : "draft4"
}

const collect = (document: unknown): Check[] => {
  const checks: Check[] = []
  const walk = (value: unknown, pointer: string): void => {
    if (Array.isArray(value)) {
      value.forEach((item, index) => walk(item, `${pointer}/${index}`))
      return
    }
    if (!isObject(value)) return
    if (SCHEMA_HINTS.some((key) => key in value) && !("$ref" in value)) {
      const standalone = !hasRef(value)
      if ("example" in value) checks.push({ pointer, schema: value, standalone, value: value["example"] })
      if ("default" in value) checks.push({ pointer, schema: value, standalone, value: value["default"] })
    }
    for (const [key, child] of Object.entries(value)) if (!SKIPPED.has(key)) walk(child, `${pointer}/${escape(key)}`)
  }
  walk(document, "")
  return checks
}

const read = (file: string): unknown => {
  const text = readFileSync(join(CORPUS, file), "utf8")
  try {
    return file.endsWith(".json") ? JSON.parse(text) : parse(text, { maxAliasCount: -1, uniqueKeys: false })
  } catch {
    return undefined
  }
}

/** The OpenAPI documents of the corpus (sorted by file name) with their checks; empty without a corpus. */
export const loadWorkload = (): Workload[] => {
  if (!existsSync(CORPUS)) return []
  const files = readdirSync(CORPUS)
    .filter((file) => /^oas-.*\.(json|ya?ml)$/.test(file))
    .sort()
  const out: Workload[] = []
  for (const file of files) {
    const document = read(file)
    if (!isObject(document)) continue
    out.push({ file, document, dialect: dialectOf(document), checks: collect(document) })
  }
  return out
}
