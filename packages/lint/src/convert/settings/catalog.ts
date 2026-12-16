// A tool's rule setting (severity and options) as settings of the native rules of the same intent, through the mapping
// table: an unknown id, an id without a native equivalent and an id out of scope are reported; options without a
// native option are reported and the rest renamed.

import { codePointCompare } from "../../core/index.ts"
import type { MappedRule } from "../mapping/index.ts"
import type { ConvertContext } from "./context.ts"
import type { Draft, EntryInput } from "./draft.ts"

/** True when a table entry has native rules. */
export const isMapped = (entry: MappedRule | undefined): entry is MappedRule =>
  entry !== undefined && entry.native.length > 0

/** The report entry of a rule the table does not have, or has without native rules. */
export const unmappedEntry = (id: string, entry: MappedRule | undefined, where = ""): EntryInput => {
  if (entry === undefined) return { id, outcome: "unconvertible", reason: "unknown-rule", note: where }
  const note = [entry.note, where].filter((part) => part !== undefined && part !== "").join("; ")
  return { id, outcome: "unconvertible", reason: entry.reason ?? "no-native-equivalent", note }
}

/** The report entry of a mapped rule with native rules (`catalog` when it matches exactly, else `approximate`). */
export const mappedEntry = (entry: MappedRule, unknownOptions: readonly string[] = []): EntryInput => {
  const options =
    unknownOptions.length === 0 ? undefined : `options without a native option: ${unknownOptions.join(", ")}`
  const note = [entry.note, options].filter((part) => part !== undefined).join("; ")
  const exact = entry.fidelity === "same" && unknownOptions.length === 0
  return {
    id: entry.id,
    outcome: exact ? "catalog" : "approximate",
    target: entry.native,
    ...(unknownOptions.length > 0 ? { reason: "unsupported-option" as const } : {}),
    note,
  }
}

/** The native options of a tool rule's options, and the names without a native option. */
const nativeOptions = (entry: MappedRule, options: Readonly<Record<string, unknown>> | undefined) => {
  const mapped: Record<string, unknown> = {}
  const unknown: string[] = []
  for (const [name, value] of Object.entries(options ?? {}).sort(([a], [b]) => codePointCompare(a, b))) {
    const target = entry.options?.[name]
    if (target === undefined) unknown.push(name)
    else mapped[target] = value
  }
  return { mapped, unknown }
}

/**
 * Applies a tool rule setting: every native rule of the rule's entry gets the `severity` (a native severity or `on`) and
 * the mapped options. Returns the native ids it set (none for an unconvertible rule).
 */
export const applySetting = (
  context: ConvertContext,
  draft: Draft,
  id: string,
  {
    severity,
    options,
  }: { readonly severity: string; readonly options?: Readonly<Record<string, unknown>> | undefined },
): readonly string[] => {
  const entry = context.mapping.rule(draft.tool, id)
  if (!isMapped(entry)) {
    draft.report(unmappedEntry(id, entry))
    return []
  }
  draft.converted.add(id)
  const { mapped, unknown } = nativeOptions(entry, options)
  for (const target of entry.native)
    draft.set(target, Object.keys(mapped).length === 0 ? { severity } : { severity, options: mapped })
  draft.report(mappedEntry(entry, unknown))
  return entry.native
}
