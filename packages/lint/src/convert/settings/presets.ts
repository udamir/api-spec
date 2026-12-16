// A tool preset as a native preset plus deltas: the preset's rules (in the extends mode's selection) map to native ids
// through the table; the native preset the conversion starts from is the one the preset names (else the mode's), and
// once every file is read, the native rules of the preset's API types that the selection lacks are turned off and the
// selected ones outside the native preset turned on (`deltas`). Preset rules without a native rule are reported.

import { codePointCompare } from "../../core/index.ts"
import type { ConvertContext } from "./context.ts"
import { mappedEntry, unmappedEntry } from "./catalog.ts"
import { ON, type Draft, type NativePresetName, type Setting } from "./draft.ts"

/** Applies a tool preset extended with `mode`; returns false for a preset the table does not have. */
export const applyPreset = (
  context: ConvertContext,
  draft: Draft,
  id: string,
  mode: "recommended" | "all" | "off",
): void => {
  const preset = context.mapping.preset(draft.tool, id)
  if (preset === undefined) {
    draft.report({ id, outcome: "unconvertible", reason: "unknown-rule", note: "an unknown preset" })
    return
  }
  if (preset.reason !== undefined) {
    draft.report({ id, outcome: "unconvertible", reason: preset.reason, note: preset.note })
    return
  }
  if (mode === "off") {
    draft.report({ id, outcome: "catalog", note: "extended with its rules off" })
    return
  }
  const base: NativePresetName = preset.native ?? mode
  const selected = new Set<string>()
  const where = `in the preset ${id}`
  for (const member of context.mapping.members(draft.tool, preset, mode)) {
    if (member.native.length === 0) {
      draft.report(unmappedEntry(member.id, member, where))
      draft.presetGaps.add(member.id)
      continue
    }
    for (const target of member.native) selected.add(target)
    draft.converted.add(member.id)
    draft.report(mappedEntry(member))
  }
  draft.selections.push({ base, families: preset.families, selected })
  draft.report({ id, outcome: "catalog", target: [context.catalog.presetName(base)], note: preset.note })
}

const ORDER: readonly NativePresetName[] = ["spec", "recommended", "all"]

/** The native preset of several selections: the widest. */
export const basePreset = (bases: readonly NativePresetName[]): NativePresetName | undefined =>
  bases.length === 0 ? undefined : ORDER[Math.max(...bases.map((base) => ORDER.indexOf(base)))]

/**
 * The settings that make the native preset `base` select what the drafts' presets select: for each API type a preset
 * covers, the native rules of that type outside every selection are off, and the selected ones outside `base` are on.
 */
export const presetDeltas = (
  context: ConvertContext,
  base: NativePresetName,
  drafts: readonly Draft[],
): Map<string, Setting> => {
  const selections = drafts.flatMap((draft) => draft.selections)
  const selected = new Set(selections.flatMap((selection) => [...selection.selected]))
  const families = new Set(selections.flatMap((selection) => selection.families))
  const inBase = context.catalog.presetIds(base)
  const deltas = new Map<string, Setting>()
  for (const id of [...inBase].sort(codePointCompare))
    if (!selected.has(id) && context.catalog.familiesOf(id).some((family) => families.has(family)))
      deltas.set(id, { severity: "off" })
  for (const id of [...selected].sort(codePointCompare))
    if (!inBase.has(id) && context.catalog.has(id)) deltas.set(id, { severity: ON })
  return deltas
}
