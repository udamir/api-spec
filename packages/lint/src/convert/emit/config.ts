// The drafts of the converted files merged into one `aspec-lint.yaml`: the widest native preset of their presets with
// the deltas that make it select what they select, then every file's settings in input order (a later file's setting
// wins), the declarative rules (renamed when a name is taken), the rules kept files still run, `overrides`, `apis` and
// `import` in input order, and the ignore files the configuration names. Settings of ids the native catalog does not have are left out (the caller reports them).

import { codePointCompare } from "../../core/index.ts"
import type { ConvertContext } from "../settings/context.ts"
import { ON, type Draft, type NativePresetName, type Setting } from "../settings/draft.ts"
import { basePreset, presetDeltas } from "../settings/presets.ts"
import type { ExtendsEntry, NativeConfig, NativeRule, NativeSetting } from "../types.ts"

/** The merged configuration, and the declarative rules renamed because their name was taken (old → new). */
export interface BuiltConfig {
  readonly config: NativeConfig
  readonly renamed: ReadonlyMap<string, string>
  /** Native ids the drafts set that the catalog does not have. */
  readonly missing: readonly string[]
}

const nativeSetting = (context: ConvertContext, id: string, setting: Setting): NativeSetting => {
  const severity = setting.severity === ON ? context.catalog.severityOf(id) : setting.severity
  return setting.options === undefined ? severity : { severity, options: setting.options }
}

/** A name not in `taken` (which holds `name`): `custom-<name>`, `custom-<name>-2`, … */
const freeName = (name: string, taken: ReadonlySet<string>): string => {
  for (let index = 1; ; index += 1) {
    const candidate = index === 1 ? `custom-${name}` : `custom-${name}-${String(index)}`
    if (!taken.has(candidate)) return candidate
  }
}

const sortedRecord = <T>(entries: Iterable<readonly [string, T]>): Record<string, T> =>
  Object.fromEntries([...entries].sort(([a], [b]) => codePointCompare(a, b)))

type Rules = Map<string, NativeSetting | NativeRule>

/** The native settings of the drafts over the deltas of their presets, and the ids the catalog does not have. */
const settingRules = (context: ConvertContext, drafts: readonly Draft[], base: NativePresetName | undefined) => {
  const settings = new Map<string, Setting>(base === undefined ? [] : presetDeltas(context, base, drafts))
  for (const draft of drafts) for (const [id, setting] of draft.settings) settings.set(id, setting)
  const missing = [...settings.keys()].filter((id) => !context.catalog.has(id)).sort(codePointCompare)
  const rules: Rules = new Map()
  for (const [id, setting] of settings) if (context.catalog.has(id)) rules.set(id, nativeSetting(context, id, setting))
  return { rules, missing }
}

/** Adds the drafts' declarative rules (renamed when the name is a native id or taken); returns the renames. */
const addDeclarative = (context: ConvertContext, drafts: readonly Draft[], rules: Rules): Map<string, string> => {
  const renamed = new Map<string, string>()
  const declared = new Map<string, string>()
  for (const draft of drafts)
    for (const [name, rule] of draft.rules) {
      let target = declared.get(name)
      if (target === undefined) {
        const taken = rules.has(name) || context.catalog.has(name)
        target = taken ? freeName(name, new Set([...rules.keys(), name])) : name
        declared.set(name, target)
        if (target !== name) renamed.set(name, target)
      }
      rules.set(target, rule)
    }
  return renamed
}

/** Adds the settings of the rules kept files run through their tool. */
const addToolSettings = (context: ConvertContext, drafts: readonly Draft[], rules: Rules): void => {
  for (const draft of drafts)
    for (const [name, severity] of draft.toolSettings)
      if (!rules.has(name) && !context.catalog.has(name)) rules.set(name, severity === ON ? "warn" : severity)
}

/** A member of the configuration when the list is not empty. */
const member = <T>(name: string, list: readonly T[]): Record<string, readonly T[]> =>
  list.length === 0 ? {} : { [name]: list }

/** Merges the drafts (in input order); `ignoreFiles`: the ignore files the configuration names. */
export const buildConfig = (
  context: ConvertContext,
  drafts: readonly Draft[],
  ignoreFiles: readonly string[] = [],
): BuiltConfig => {
  const base = basePreset(drafts.flatMap((draft) => draft.selections.map((selection) => selection.base)))
  const { rules, missing } = settingRules(context, drafts, base)
  const renamed = addDeclarative(context, drafts, rules)
  addToolSettings(context, drafts, rules)
  const extendsList: ExtendsEntry[] = [
    ...(base === undefined ? [] : [context.catalog.presetName(base)]),
    ...drafts.flatMap((draft) => draft.extends),
  ]
  const config: NativeConfig = {
    ...member("extends", extendsList),
    ...member(
      "import",
      drafts.flatMap((draft) => draft.imports),
    ),
    ...member("ignoreFiles", ignoreFiles),
    ...(rules.size === 0 ? {} : { rules: sortedRecord(rules) }),
    ...member(
      "overrides",
      drafts.flatMap((draft) => draft.overrides),
    ),
    ...member(
      "apis",
      drafts.flatMap((draft) => draft.apis),
    ),
  }
  return { config, renamed, missing }
}
