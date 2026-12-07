// Redocly CLI 2.87.0's `.redocly.lint-ignore.yaml` (`config/load.ts` `loadIgnoreConfig`, `config/config.ts`
// `addIgnore`/`saveIgnore`): `file → rule id → [pointers]`, files relative to the ignore file's directory (URLs as
// written), pointers `#/` plus the path's tokens escaped with `~0`/`~1` only (no percent-encoding; `#/` is the root).
// A problem is ignored when the pointer of its first location equals an entry's exactly.

import { dirname, isAbsolute, relative, resolve, sep } from "node:path"
import { escapePointerToken, isObject, type JsonPath } from "@api-spec/lint-core"
import { yamlScalar } from "./scalar.ts"
import type { LintedDocument } from "./types.ts"

/** The comment Redocly writes at the top of a generated file. */
export const REDOCLY_IGNORE_BANNER =
  "# This file instructs Redocly's linter to ignore the rules contained for specific parts of your API.\n" +
  "# See https://redocly.com/docs/cli/ for more information.\n"

/** Redocly's `isAbsoluteUrl`: such file names are kept as written. */
export const isAbsoluteUrl = (file: string): boolean => /^(?:https?:\/\/|file:|data:)/.test(file)

/** Redocly's pointer of a path. */
export const redoclyPointer = (path: JsonPath): string =>
  path.length === 0 ? "#/" : `#${path.map((segment) => `/${escapePointerToken(String(segment))}`).join("")}`

/** The path of a Redocly pointer (`#/a/b`; `#/` and `#` are the root); tokens are unescaped, never percent-decoded. */
export const redoclyPath = (pointer: string): string[] => {
  const body = pointer.startsWith("#") ? pointer.slice(1) : pointer
  if (body === "" || body === "/") return []
  return body
    .slice(body.startsWith("/") ? 1 : 0)
    .split("/")
    .map((token) => token.replaceAll("~1", "/").replaceAll("~0", "~"))
}

/** A file named in an ignore file, resolved against the ignore file's directory (`resolvePath`). */
export const resolveIgnored = (directory: string, file: string): string =>
  isAbsoluteUrl(file) ? file : resolve(directory, file)

/** One written entry before its rule id is mapped. */
export interface RawEntry {
  readonly file: string
  readonly rule: string
  readonly pointer: string
}

const describe = (value: unknown): string => (Array.isArray(value) ? "a list" : value === null ? "null" : typeof value)

const rulesOf = (file: string, rules: unknown, notes: string[]): RawEntry[] => {
  if (!isObject(rules)) {
    notes.push(`'${file}' maps to ${describe(rules)}, not to rule ids: ignored`)
    return []
  }
  return Object.entries(rules).flatMap(([rule, pointers]) => {
    if (!Array.isArray(pointers)) {
      notes.push(`'${file}' rule '${rule}' maps to ${describe(pointers)}, not to a list of pointers: ignored`)
      return []
    }
    const kept = pointers.filter((pointer): pointer is string => typeof pointer === "string")
    if (kept.length < pointers.length)
      notes.push(`'${file}' rule '${rule}' lists pointers that are not strings: ignored`)
    return kept.map((pointer) => ({ file, rule, pointer }))
  })
}

/** The entries of a parsed ignore file, with notes for what is not Redocly's shape (Redocly skips them). */
export const redoclyEntries = (data: unknown, notes: string[]): RawEntry[] => {
  if (data === null || data === undefined) return []
  if (!isObject(data)) {
    notes.push(`the file is ${describe(data)}, not a map of files: ignored`)
    return []
  }
  return Object.entries(data).flatMap(([file, rules]) => rulesOf(file, rules, notes))
}

/** The pointers by rule by resolved file, in insertion order (Redocly's `IgnoreConfig`). */
type IgnoreMap = Map<string, Map<string, Set<string>>>

const add = (map: IgnoreMap, source: string, rule: string, pointer: string): void => {
  let rules = map.get(source)
  if (rules === undefined) map.set(source, (rules = new Map<string, Set<string>>()))
  let pointers = rules.get(rule)
  if (pointers === undefined) rules.set(rule, (pointers = new Set()))
  pointers.add(pointer)
}

const fileName = (directory: string, source: string): string =>
  isAbsoluteUrl(source) || !isAbsolute(source) ? source : relative(directory, source).split(sep).join("/")

const write = (map: IgnoreMap, directory: string): string => {
  if (map.size === 0) return `${REDOCLY_IGNORE_BANNER}{}\n`
  let out = REDOCLY_IGNORE_BANNER
  for (const [source, rules] of map) {
    out += `${yamlScalar(fileName(directory, source))}:\n`
    for (const [rule, pointers] of rules) {
      out += `  ${yamlScalar(rule)}:\n`
      for (const pointer of pointers) out += `    - ${yamlScalar(pointer)}\n`
    }
  }
  return out
}

/**
 * Redocly's `--generate-ignore-file`: the entries of the previous file, each linted document's own entries dropped
 * (`clearIgnoreForRef`) and every problem of its lint added at its file, rule and pointer (problems already ignored
 * included), written relative to the ignore file's directory. Problems without a file are left out.
 */
export const generateRedoclyIgnore = (
  file: string,
  previous: readonly RawEntry[],
  linted: readonly LintedDocument[],
): { readonly text: string; readonly problems: number } => {
  const directory = dirname(file)
  const map: IgnoreMap = new Map()
  for (const entry of previous) add(map, resolveIgnored(directory, entry.file), entry.rule, entry.pointer)
  let problems = 0
  for (const { document, problems: found } of linted) {
    map.delete(document)
    for (const problem of found) {
      if (problem.source === undefined) continue
      add(map, problem.source, problem.code, redoclyPointer(problem.path))
      problems++
    }
  }
  return { text: write(map, directory), problems }
}
