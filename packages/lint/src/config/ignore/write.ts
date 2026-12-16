// Writing an ignore file: the entries of the previous file with each linted document's entries replaced by the
// problems of its lint. Documents relative to the file's directory (URLs as they are), rules (`<tool>:<code>` for a
// tool's results), pointers in URI fragment form; each level sorted by code point, written by `@api-spec/yaml`.

import { dirname, isAbsolute, relative, sep } from "node:path"
import { stringify } from "@api-spec/yaml"
import { codePointCompare, toFragmentPointer, toPointer, type JsonPath } from "../../core/index.ts"
import type { IgnoreFile, IgnoredProblem, LintedDocument } from "./types.ts"

/** Pointers by rule by source; a pointer is kept under its RFC 6901 form, with its written spelling. */
type Entries = Map<string, Map<string, Map<string, string>>>

interface Written {
  readonly source: string
  readonly rule: string
  readonly path: JsonPath
  readonly pointer: string
}

const add = (entries: Entries, { source, rule, path, pointer }: Written): void => {
  let rules = entries.get(source)
  if (rules === undefined) entries.set(source, (rules = new Map<string, Map<string, string>>()))
  let pointers = rules.get(rule)
  if (pointers === undefined) rules.set(rule, (pointers = new Map<string, string>()))
  const key = toPointer(path)
  if (!pointers.has(key)) pointers.set(key, pointer)
}

/** The rule a problem is written under: its code, prefixed by its tool for a tool's result. */
export const ruleOf = (problem: IgnoredProblem): string =>
  problem.tool === undefined ? problem.code : `${problem.tool}:${problem.code}`

/** The pointer of a path in URI fragment form (`#` for the root). */
export const fragmentOf = (path: JsonPath): string => (path.length === 0 ? "#" : toFragmentPointer(path))

/** How the file names a source: relative to its directory with `/` separators; a URL as it is. */
const writtenSource = (directory: string, source: string): string =>
  isAbsolute(source) ? relative(directory, source).split(sep).join("/") : source

const sorted = <T>(map: ReadonlyMap<string, T>): [string, T][] => [...map].sort(([a], [b]) => codePointCompare(a, b))

const text = (entries: Entries, directory: string): string => {
  const documents = new Map<string, Map<string, string[]>>()
  const named = sorted(new Map([...entries].map(([source, rules]) => [writtenSource(directory, source), rules])))
  for (const [file, rules] of named)
    documents.set(
      file,
      new Map(sorted(rules).map(([rule, pointers]) => [rule, [...pointers.values()].sort(codePointCompare)])),
    )
  return stringify(documents)
}

/**
 * The text of `file` after a generation: the entries of `previous` (the file as read, if it exists) for documents
 * not linted, then every problem of the linted documents that names a file. Returns the text and the problems written.
 */
export const writeIgnoreFile = (
  file: string,
  previous: IgnoreFile | undefined,
  linted: readonly LintedDocument[],
): { readonly text: string; readonly problems: number } => {
  const replaced = new Set(linted.map((document) => document.document))
  const entries: Entries = new Map()
  for (const entry of previous?.entries ?? [])
    if (!replaced.has(entry.source))
      add(entries, { source: entry.source, rule: entry.rule, path: entry.suppression.path, pointer: entry.pointer })
  let problems = 0
  for (const document of linted)
    for (const problem of document.problems) {
      if (problem.source === undefined) continue
      add(entries, {
        source: problem.source,
        rule: ruleOf(problem),
        path: problem.path,
        pointer: fragmentOf(problem.path),
      })
      problems += 1
    }
  return { text: text(entries, dirname(file)), problems }
}
