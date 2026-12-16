// The vendor-neutrality scan shared by the guard of `@api-spec/lint` (`test/vendor-neutral.test.ts`) and the guard of
// the `aspec lint` command (`packages/cli/test/lint/vendor-neutral.test.ts`). The list of vendor words lives here, in
// one place. A file names a vendor when one of its lines does (code, comments, data); each guard keeps an allowlist of
// `path → count of matching lines` that may only shrink.

import { readdirSync, readFileSync, writeFileSync } from "node:fs"
import { join, relative, sep } from "node:path"

/** The vendor words, matched case-insensitively as whole words (camelCase and `_` split words). */
export const VENDOR_WORDS: readonly string[] = [
  "spectral",
  "stoplight",
  "redocly",
  "vacuum",
  "quobix",
  "buf",
  "parser-js",
  "@asyncapi/parser",
  "graphql-eslint",
  "eslint",
  "owasp",
  "nimma",
  "jsonpath-plus",
  "yaml-ast-parser",
  "json-ref-resolver",
  "cliui",
  "chalk",
  "colorette",
  "ajv",
  "api-linter",
]

/** Preset and alias names of the configuration mapping (`"spectral:oas"`, `'redocly:all'`, …): allowed anywhere. */
const PRESET_LITERAL = /(["'`])(?:spectral|redocly|graphql-eslint):[^"'`\s]*\1/g

/** Linter directive comments (`eslint-disable-next-line`): a comment syntax, not a reference to the vendor. */
const DIRECTIVE = /\beslint-(?:disable|enable)(?:-next-line|-line)?\b/gi

const escape = (word: string): string => word.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")

/** One word: no letter or digit right before or after it. */
const WORDS = new RegExp(`(?<![a-z0-9])(?:${VENDOR_WORDS.map(escape).join("|")})(?![a-z0-9])`, "i")

/** The line with spaces at camelCase word boundaries (`redoclyRuleset` → `redocly Ruleset`, `AJVErrors` → `AJV Errors`). */
const splitCamel = (line: string): string =>
  line.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")

/** True when the line names a vendor outside the allowed preset literals and directive comments. */
export const namesVendor = (line: string): boolean => {
  const text = line.replace(PRESET_LITERAL, "").replace(DIRECTIVE, "")
  return WORDS.test(text) || WORDS.test(splitCamel(text))
}

/** The scanned extensions. */
const SCANNED = /\.(?:ts|md|json)$/

const listFiles = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? listFiles(join(dir, entry.name)) : SCANNED.test(entry.name) ? [join(dir, entry.name)] : [],
  )

/** What one guard scans: files under `roots` (relative to `base`) accepted by `include`, minus the `exempt` prefixes. */
export interface ScanScope {
  readonly base: string
  readonly roots: readonly string[]
  readonly include?: (path: string) => boolean
  readonly exempt?: readonly string[]
}

/** The matching lines of one file: its path (relative to the base, `/` separators) and its lines (1-based). */
export interface FileMatches {
  readonly path: string
  readonly lines: readonly { readonly line: number; readonly text: string }[]
}

/** Every scanned file with at least one matching line, sorted by path (code point order). */
export const scan = (scope: ScanScope): FileMatches[] => {
  const found: FileMatches[] = []
  for (const root of scope.roots)
    for (const file of listFiles(join(scope.base, root))) {
      const path = relative(scope.base, file).split(sep).join("/")
      if (scope.include !== undefined && !scope.include(path)) continue
      if ((scope.exempt ?? []).some((prefix) => path.startsWith(prefix))) continue
      const lines = readFileSync(file, "utf8")
        .split("\n")
        .flatMap((text, index) => (namesVendor(text) ? [{ line: index + 1, text: text.trim() }] : []))
      if (lines.length > 0) found.push({ path, lines })
    }
  return found.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
}

export type Allowlist = Readonly<Record<string, number>>

/** The allowlist of a scan: `path → count of matching lines`, sorted by path. */
export const allowlistOf = (found: readonly FileMatches[]): Allowlist =>
  Object.fromEntries(found.map((file) => [file.path, file.lines.length]))

const REWRITE = "lower the entry (ASPEC_VENDOR_ALLOW=write)"

/**
 * The problems of a scan against its allowlist: a file not listed that names a vendor, a file with more matching lines
 * than recorded (with the lines), and a file with fewer than recorded or none (the entry must shrink or go, so the list
 * only shrinks).
 */
export const compare = (found: readonly FileMatches[], allow: Allowlist): string[] => {
  const problems: string[] = []
  const seen = new Set<string>()
  for (const file of found) {
    seen.add(file.path)
    const allowed = allow[file.path]
    const count = file.lines.length
    const detail = file.lines.map((match) => `\n  ${file.path}:${match.line}: ${match.text}`).join("")
    if (allowed === undefined) problems.push(`${file.path}: names a vendor in ${count} lines, not allowlisted${detail}`)
    else if (count > allowed)
      problems.push(`${file.path}: names a vendor in ${count} lines, allowlist records ${allowed}${detail}`)
    else if (count < allowed)
      problems.push(`${file.path}: names a vendor in ${count} lines, allowlist records ${allowed}: ${REWRITE}`)
  }
  for (const path of Object.keys(allow).sort())
    if (!seen.has(path)) problems.push(`${path}: names no vendor any more: remove its entry (ASPEC_VENDOR_ALLOW=write)`)
  return problems
}

/** True when the run should rewrite the allowlist from the scan instead of checking it. */
export const writeMode = (): boolean => process.env["ASPEC_VENDOR_ALLOW"] === "write"

/** Reads an allowlist file (missing: empty). */
export const readAllowlist = (file: string): Allowlist => {
  try {
    return JSON.parse(readFileSync(file, "utf8")) as Allowlist
  } catch {
    return {}
  }
}

/** Writes an allowlist file: sorted by path, two-space JSON, a final newline. */
export const writeAllowlist = (file: string, allow: Allowlist): void => {
  const sorted = Object.fromEntries(Object.entries(allow).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
  writeFileSync(file, `${JSON.stringify(sorted, null, 2)}\n`)
}
