// A module configuration's lint settings: `use` and `except` (rule ids and categories; without `use`, the version's
// default category) select an exact set of rules, which becomes a selection of native protobuf rules; the naming
// options with a native option set it; `ignore` and `ignore_only` paths become `overrides` that turn the selected (or
// named) rules off for those files.

import { codePointCompare, isPlainObject } from "../../core/index.ts"
import type { MappedRule } from "../mapping/index.ts"
import { MODULE_DEFAULT_USE, MODULE_IGNORED_OPTIONS, MODULE_LINT, MODULE_OPTIONS } from "../mapping/tools.ts"
import { mappedEntry, unmappedEntry } from "../settings/catalog.ts"
import type { ConvertContext } from "../settings/context.ts"
import { ON, type Draft } from "../settings/draft.ts"
import type { NativeSetting } from "../types.ts"

type Data = Readonly<Record<string, unknown>>

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : []

/** The rules an id names: a category's members, a rule, or none (reported). */
const expand = (context: ConvertContext, draft: Draft, id: string, report: boolean): MappedRule[] => {
  const preset = context.mapping.preset(draft.tool, id)
  if (preset !== undefined) return [...context.mapping.members(draft.tool, preset, "all")]
  const rule = context.mapping.rule(draft.tool, id)
  if (rule !== undefined) return [rule]
  if (report) draft.report({ id, outcome: "unconvertible", reason: "unknown-rule" })
  return []
}

/** The native ids of a rule or category id. */
const nativeIds = (context: ConvertContext, draft: Draft, id: string): string[] =>
  [...new Set(expand(context, draft, id, false).flatMap((rule) => rule.native))].sort(codePointCompare)

/** The `overrides` entry that turns `ids` off below `paths`. */
const ignored = (ids: readonly string[], paths: readonly string[]) => ({
  files: paths.map((path) => `${path.replace(/\/+$/, "")}/**`),
  rules: Object.fromEntries(ids.map((id): [string, NativeSetting] => [id, "off"])),
})

const options = (draft: Draft, lint: Data, selected: ReadonlySet<string>): void => {
  for (const [option, [id, native]] of Object.entries(MODULE_OPTIONS)) {
    const value = lint[option]
    if (value === undefined) continue
    draft.set(id, { severity: selected.has(id) ? ON : "off", options: { [native]: value } })
    draft.report({ id: option, outcome: "catalog", target: [id] })
  }
  for (const option of MODULE_IGNORED_OPTIONS)
    if (lint[option] !== undefined)
      draft.report({
        id: option,
        outcome: "unconvertible",
        reason: "unsupported-option",
        note: "no native counterpart",
      })
}

/** The native ids the selected rules map to (each rule reported once). */
const selection = (context: ConvertContext, draft: Draft, lint: Data, version: string): Set<string> => {
  const use = strings(lint["use"])
  const except = new Set(
    strings(lint["except"]).flatMap((id) => expand(context, draft, id, true).map((rule) => rule.id)),
  )
  const chosen = (use.length > 0 ? use : [MODULE_DEFAULT_USE[version] ?? "STANDARD"]).flatMap((id) =>
    expand(context, draft, id, true),
  )
  const selected = new Set<string>()
  const done = new Set<string>()
  for (const rule of chosen) {
    if (except.has(rule.id) || done.has(rule.id)) continue
    done.add(rule.id)
    if (rule.native.length === 0) draft.report(unmappedEntry(rule.id, rule))
    else {
      for (const id of rule.native) selected.add(id)
      draft.converted.add(rule.id)
      draft.report(mappedEntry(rule))
    }
  }
  return selected
}

/** The `overrides` of `ignore` (every selected rule) and `ignore_only` (the named rules). */
const ignores = (context: ConvertContext, draft: Draft, lint: Data, selected: ReadonlySet<string>): void => {
  const ignore = strings(lint["ignore"])
  if (ignore.length > 0 && selected.size > 0)
    draft.overrides.push(ignored([...selected].sort(codePointCompare), ignore))
  const only = isPlainObject(lint["ignore_only"]) ? lint["ignore_only"] : {}
  for (const [id, paths] of Object.entries(only)) {
    const ids = nativeIds(context, draft, id)
    if (ids.length > 0 && strings(paths).length > 0) draft.overrides.push(ignored(ids, strings(paths)))
  }
}

/** Converts a module configuration's lint settings. */
export const convertModule = (context: ConvertContext, draft: Draft, data: unknown): void => {
  if (!isPlainObject(data) || !isPlainObject(data[MODULE_LINT])) return
  const lint = data[MODULE_LINT]
  const version = typeof data["version"] === "string" ? data["version"] : "v1"
  const selected = selection(context, draft, lint, version)
  draft.selections.push({ base: "recommended", families: ["protoapi"], selected })
  options(draft, lint, selected)
  ignores(context, draft, lint, selected)
}
