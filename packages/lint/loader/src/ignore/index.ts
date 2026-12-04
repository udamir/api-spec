// Ignore files imported into exact-pointer suppressions (design 13 F8, 14 §14.5): each entry suppresses the results of
// its rule at exactly its file and pointer. Rule ids are alias-aware: a vendor id names its catalog rules by canonical
// id too, so an entry keeps working whichever profile or display id the rule runs under. Loaded on first use.

import { dirname } from "node:path"
import { parseYaml } from "@fast-lint/adapters"
import { loadCatalog, resolveRuleId, type Catalog, type Dialect } from "@fast-lint/rulesets"
import type { LoaderIO } from "../io.ts"
import { generateRedoclyIgnore, redoclyEntries, redoclyPath, resolveIgnored, type RawEntry } from "./redocly.ts"
import type { IgnoreEntry, IgnoreFile, LintedDocument } from "./types.ts"

export interface IgnoreReadOptions {
  /** How the file is read (default: the file system). */
  readonly io?: Pick<LoaderIO, "readFile">
  /** The catalog rule ids map through (default: `@fast-lint/rulesets`' `loadCatalog()`). */
  readonly catalog?: Catalog
}

const catalogOf = async (options: IgnoreReadOptions): Promise<Catalog> => options.catalog ?? (await loadCatalog())

/**
 * The names an entry's rule id suppresses: the id itself (result codes, custom and assertion rules) and the canonical
 * ids of the catalog rules it is an alias of in `dialect` (several for a composite id such as `security-defined`).
 */
export const suppressedNames = (catalog: Catalog, dialect: Dialect, id: string): string[] => {
  const targets = resolveRuleId(catalog, dialect, id)?.targets ?? []
  return [...new Set([id, ...targets.map((target) => target.rule.id)])]
}

/** The written entries of a Redocly ignore file's text, with notes; a syntax error leaves no entry (as Redocly). */
const parseEntries = (text: string, file: string): { entries: RawEntry[]; notes: string[] } => {
  const parsed = parseYaml(text, file)
  const notes: string[] = []
  const syntax = parsed.diagnostics.find((diagnostic) => diagnostic.severity === 0)
  if (syntax !== undefined) return { entries: [], notes: [`not read: ${syntax.message}`] }
  return { entries: redoclyEntries(parsed.data, notes), notes }
}

/** Maps written entries to suppressions (one lookup per distinct rule id). */
const toEntries = (file: string, raw: readonly RawEntry[], catalog: Catalog): IgnoreEntry[] => {
  const names = new Map<string, readonly string[]>()
  const namesOf = (rule: string): readonly string[] => {
    let known = names.get(rule)
    if (known === undefined) names.set(rule, (known = suppressedNames(catalog, "redocly", rule)))
    return known
  }
  const directory = dirname(file)
  return raw.map((entry) => {
    const source = resolveIgnored(directory, entry.file)
    const rules = namesOf(entry.rule)
    return { ignoreFile: file, ...entry, source, suppression: { source, path: redoclyPath(entry.pointer), rules } }
  })
}

/**
 * An ignore file's text read (Redocly's `.redocly.lint-ignore.yaml` format). A file that is not valid YAML, or entries
 * of another shape, give notes instead of entries, since Redocly skips them silently.
 */
export const parseIgnoreFile = async (
  file: string,
  text: string,
  options: IgnoreReadOptions = {},
): Promise<IgnoreFile> => {
  const { entries, notes } = parseEntries(text, file)
  return { file, format: "redocly", entries: toEntries(file, entries, await catalogOf(options)), notes }
}

/**
 * Redocly's `--generate-ignore-file` for `file`: its previous entries (`previous`, the file's text, if any) with every
 * linted document's entries replaced by the problems of its lint. Returns the new text and the problems written.
 */
export const generateIgnoreFile = (
  file: string,
  previous: string | undefined,
  linted: readonly LintedDocument[],
): { readonly text: string; readonly problems: number } =>
  generateRedoclyIgnore(file, previous === undefined ? [] : parseEntries(previous, file).entries, linted)

export { redoclyPath, redoclyPointer } from "./redocly.ts"
export type * from "./types.ts"
