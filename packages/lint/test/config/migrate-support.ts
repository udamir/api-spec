// Test support for the migration parity suites: a configuration's documents linted with the vendor configuration and
// with the `fast-lint.yaml` that `fast-lint migrate` writes for it, compared result by result; `--native` agreement.

import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, relative } from "node:path"
import { migrateConfiguration, type MigrateOptions, type MigrationResult } from "../../src/config/index.ts"
import { createLinter, type LintOptions, type Result } from "../../src/linter/index.ts"

/** A fresh directory with the files. */
export const writeTree = (files: Readonly<Record<string, string>>, prefix = "fast-lint-migrate-"): string => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)))
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true })
    writeFileSync(join(dir, name), text)
  }
  return dir
}

export const removeTree = (dir: string): void => rmSync(dir, { recursive: true, force: true })

/** A result as compared: file, code, severity, path, range, message (the directory written as `{dir}`). */
const shown = (result: Result, dir: string): string =>
  JSON.stringify([
    relative(dir, result.source ?? ""),
    result.code,
    result.severity,
    result.path.map(String),
    result.range,
    result.message.split(dir).join("{dir}"),
  ])

/** The place of a result (its file, path and severity): a native rule's result there has another code or message. */
const placeOf = (result: Result, dir: string): string =>
  JSON.stringify([relative(dir, result.source ?? ""), result.path.map(String), result.severity])

/** A lint outcome: the results in order, or the error messages of a configuration that does not load. */
export type Outcome = { readonly results: readonly Result[] } | { readonly errors: readonly string[] }

/** The messages of an error, each without the prefix that places it in `fast-lint.yaml` (`#/import/0: `). */
export const errorMessages = (error: unknown, dir: string): string[] => {
  const errors: readonly unknown[] = error instanceof AggregateError ? error.errors : [error]
  return errors.map((item) =>
    (item instanceof Error ? item.message : String(item))
      .replace(/^#\/import\/\d+: /, "")
      .split(dir)
      .join("{dir}"),
  )
}

/** Lints the documents with a configuration. */
export const lintWith = async (
  ruleset: string,
  documents: readonly string[],
  dir: string,
  options: Partial<LintOptions> = {},
): Promise<Outcome> => {
  try {
    const linter = createLinter({ ...options, ruleset, cwd: dir, root: dir })
    const results: Result[] = []
    for await (const found of linter.lintFiles(documents)) results.push(...found)
    return { results }
  } catch (error) {
    return { errors: errorMessages(error, dir) }
  }
}

/** The first difference between two outcomes, or undefined when they are identical. */
export const outcomeDifference = (before: Outcome, after: Outcome, dir: string): string | undefined => {
  if ("errors" in before || "errors" in after) {
    const a = JSON.stringify("errors" in before ? before.errors : "results")
    const b = JSON.stringify("errors" in after ? after.errors : "results")
    return a === b ? undefined : `vendor ${a}, migrated ${b}`
  }
  const a = before.results.map((result) => shown(result, dir))
  const b = after.results.map((result) => shown(result, dir))
  const index = a.findIndex((item, i) => item !== b[i])
  if (index === -1 && a.length === b.length) return undefined
  const at = index === -1 ? a.length : index
  return `#${String(at)}: vendor ${a[at] ?? "nothing"}, migrated ${b[at] ?? "nothing"}`
}

/** How far `--native` results agree with the vendor configuration's. */
export interface Agreement {
  readonly vendor: number
  readonly migrated: number
  /** Results equal in every field. */
  readonly identical: number
  /** Further results at the same file, path and severity (another result code or message). */
  readonly samePlace: number
}

const matchCount = (a: readonly string[], b: readonly string[]): number => {
  const counts = new Map<string, number>()
  for (const key of b) counts.set(key, (counts.get(key) ?? 0) + 1)
  let matched = 0
  for (const key of a) {
    const left = counts.get(key) ?? 0
    if (left > 0) matched++
    counts.set(key, left - 1)
  }
  return matched
}

/** The agreement of two result lists (as multisets). */
export const agreement = (before: Outcome, after: Outcome, dir: string): Agreement => {
  const a = "results" in before ? before.results : []
  const b = "results" in after ? after.results : []
  const identical = matchCount(
    a.map((result) => shown(result, dir)),
    b.map((result) => shown(result, dir)),
  )
  const places = matchCount(
    a.map((result) => placeOf(result, dir)),
    b.map((result) => placeOf(result, dir)),
  )
  return { vendor: a.length, migrated: b.length, identical, samePlace: places - identical }
}

/** Sums agreements. */
export const total = (items: readonly Agreement[]): Agreement => ({
  vendor: items.reduce((sum, item) => sum + item.vendor, 0),
  migrated: items.reduce((sum, item) => sum + item.migrated, 0),
  identical: items.reduce((sum, item) => sum + item.identical, 0),
  samePlace: items.reduce((sum, item) => sum + item.samePlace, 0),
})

/** One line of an agreement. */
export const agreementLine = (name: string, configs: number, exact: number, sum: Agreement): string => {
  const percent = (count: number): string =>
    sum.vendor === 0 ? "-" : `${((100 * count) / Math.max(sum.vendor, sum.migrated)).toFixed(1)} %`
  return `${name} --native: ${String(exact)}/${String(configs)} configurations with identical results; results ${String(sum.vendor)} vendor, ${String(sum.migrated)} native; identical ${String(sum.identical)} (${percent(sum.identical)}), same place with another code or message ${String(sum.samePlace)} (${percent(sum.identical + sum.samePlace)} together)`
}

/** Migrates in `dir` and writes `fast-lint.yaml`: the result, or the errors of a vendor configuration that fails. */
export const migrateIn = async (
  dir: string,
  options: Omit<MigrateOptions, "cwd" | "write" | "overwrite"> = {},
): Promise<MigrationResult | { readonly errors: readonly string[] }> => {
  try {
    return await migrateConfiguration({ ...options, cwd: dir, write: true, overwrite: true })
  } catch (error) {
    return { errors: errorMessages(error, dir) }
  }
}
