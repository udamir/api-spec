// A lint configuration with the GraphQL plugin's rules: flat configurations (a list of configuration objects, the
// plugin's presets already spread into them) and legacy ones (`extends` with the plugin's preset names, `overrides`).
// Every setting of a plugin rule (`<prefix><rule>`: a severity, or `[severity, options]`) converts through the table;
// settings of other plugins are not the converter's.

import { isPlainObject } from "../../core/index.ts"
import { PLUGIN_PREFIX, PLUGIN_PRESETS, PLUGIN_SEVERITIES } from "../mapping/tools.ts"
import { applySetting } from "../settings/catalog.ts"
import type { ConvertContext } from "../settings/context.ts"
import type { Draft } from "../settings/draft.ts"
import { applyPreset } from "../settings/presets.ts"

type Data = Readonly<Record<string, unknown>>

/** A setting's severity and options (`[severity, options]` or a severity alone). */
const settingOf = (value: unknown): { severity: string | undefined; options: Data | undefined } => {
  const list: readonly unknown[] = Array.isArray(value) ? value : [value]
  const [severity, options] = list
  const name = typeof severity === "string" || typeof severity === "number" ? String(severity) : ""
  return { severity: PLUGIN_SEVERITIES[name], options: isPlainObject(options) ? options : undefined }
}

const rules = (context: ConvertContext, draft: Draft, value: unknown): void => {
  if (!isPlainObject(value)) return
  for (const [name, setting] of Object.entries(value)) {
    if (!name.startsWith(PLUGIN_PREFIX)) continue
    const id = name.slice(PLUGIN_PREFIX.length)
    const { severity, options } = settingOf(setting)
    if (severity === undefined)
      draft.report({ id, outcome: "unconvertible", reason: "unsupported-option", note: "an unknown severity" })
    else applySetting(context, draft, id, { severity, options })
  }
}

const presets = (context: ConvertContext, draft: Draft, value: unknown): void => {
  for (const name of [value].flat().filter((item): item is string => typeof item === "string")) {
    const preset = Object.hasOwn(PLUGIN_PRESETS, name) ? PLUGIN_PRESETS[name] : undefined
    if (preset !== undefined) applyPreset(context, draft, preset, "recommended")
  }
}

/** One configuration object: its presets, rules and overrides. */
const configObject = (context: ConvertContext, draft: Draft, value: unknown): void => {
  if (!isPlainObject(value)) return
  presets(context, draft, value["extends"])
  rules(context, draft, value["rules"])
  if (Array.isArray(value["overrides"])) for (const item of value["overrides"]) configObject(context, draft, item)
}

/** Converts a lint configuration (flat: a list of objects; legacy: one object). */
export const convertPlugin = (context: ConvertContext, draft: Draft, data: unknown): void => {
  for (const item of Array.isArray(data) ? data : [data]) configObject(context, draft, item)
}
