// The rule ids a vendor file sets per document (Spectral and vacuum `overrides` and `except`, Redocly `apis`): a native
// setting in `fast-lint.yaml` would beat those per-document settings (design 14 §14.5 precedence), so `--native`
// leaves such rules to the vendor file. A JavaScript ruleset with overrides cannot be read here: all its rules count.

import { isPlainObject } from "../../core/index.ts"
import type { LoaderIO } from "../io.ts"
import { readData } from "./data.ts"
import type { MigrationSource } from "./types.ts"

/** Every rule set per document: `"all"` when the file cannot be read as data. */
export type Scoped = ReadonlySet<string> | "all"

const keysOf = (value: unknown): string[] => (isPlainObject(value) ? Object.keys(value) : [])

const listOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])

/** Spectral's (and vacuum's) `overrides[].rules` and `except` rule lists. */
const spectralScoped = (data: Readonly<Record<string, unknown>>): string[] => [
  ...listOf(data["overrides"]).flatMap((entry) => (isPlainObject(entry) ? keysOf(entry["rules"]) : [])),
  ...Object.values(isPlainObject(data["except"]) ? data["except"] : {}).flatMap((names) => listOf(names).map(String)),
]

/** Redocly's `apis.<alias>.rules` and its version sections (`oas3_0Rules`, ...). */
const redoclyScoped = (data: Readonly<Record<string, unknown>>): string[] =>
  Object.values(isPlainObject(data["apis"]) ? data["apis"] : {}).flatMap((api) =>
    Object.entries(isPlainObject(api) ? api : {}).flatMap(([key, rules]) =>
      key === "rules" || key.endsWith("Rules") ? keysOf(rules) : [],
    ),
  )

/** The rule ids `source` sets per document; empty when it has no overrides (`scoped` false). */
export const scopedNames = async (source: MigrationSource, scoped: boolean, io: LoaderIO): Promise<Scoped> => {
  if (!scoped) return new Set()
  const data = await readData(source.file, io)
  if (data === undefined) return "all"
  return new Set(source.dialect === "redocly" ? redoclyScoped(data) : spectralScoped(data))
}
