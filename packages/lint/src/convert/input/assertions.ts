// A configuration file with rule settings and configurable rules: `extends` (built-in configurations, configuration
// files; URLs are not fetched), `rules` (severities and options of built-in rules, configurable rules `rule/<name>`),
// the version sections (their rules apply to one API version), and `apis` (per-API settings).

import { dirname, resolve } from "node:path"
import { isPlainObject } from "../../core/index.ts"
import { convertConfigurable } from "../declarative/configurable.ts"
import {
  ASSERTION_PRESETS,
  ASSERTION_SEVERITIES,
  CONFIGURABLE_PREFIX,
  DEFAULT_PRESET,
  VERSION_SECTIONS,
} from "../mapping/tools.ts"
import { applySetting } from "../settings/catalog.ts"
import type { ConvertContext } from "../settings/context.ts"
import type { Draft } from "../settings/draft.ts"
import { applyPreset } from "../settings/presets.ts"
import type { NativeSetting } from "../types.ts"
import { readData } from "./read.ts"

type Data = Readonly<Record<string, unknown>>
type Section = { readonly name: string; readonly families: readonly string[]; readonly formats: readonly string[] }

/** One conversion of a configuration: the context and the draft it writes. */
interface Run {
  readonly context: ConvertContext
  readonly draft: Draft
}

const severityName = (value: unknown): string | undefined =>
  typeof value === "string" ? ASSERTION_SEVERITIES[value] : undefined

/** A setting's severity and options (`{ severity, …options }` or a severity alone); undefined severity: invalid. */
const settingOf = (value: unknown): { severity: string | undefined; options: Data | undefined } => {
  if (!isPlainObject(value)) return { severity: severityName(value), options: undefined }
  const { severity, ...options } = value
  return {
    severity: severityName(severity ?? "error"),
    options: Object.keys(options).length === 0 ? undefined : options,
  }
}

const configurable = ({ context, draft }: Run, name: string, rule: unknown, section?: Section) => {
  const native = name.slice(CONFIGURABLE_PREFIX.length)
  const converted = isPlainObject(rule)
    ? convertConfigurable(context.mapping, rule, section)
    : { failure: "unsupported-option" as const, note: "a configurable rule that is not an object" }
  if ("failure" in converted) {
    draft.report({ id: name, outcome: "unconvertible", reason: converted.failure, note: converted.note })
    return
  }
  const ruleName = section === undefined ? native : `${native}-${section.name}`
  draft.rules.set(ruleName, converted.rule)
  draft.converted.add(name)
  const [first] = converted.issues
  draft.report({
    id: section === undefined ? name : `${section.name}/${name}`,
    outcome: first === undefined ? "declarative" : "approximate",
    target: [ruleName],
    reason: first?.reason,
    note: converted.issues.map((issue) => issue.note).join("; "),
  })
}

/** Names the last entry after its version section; a converted setting applies to every version (approximate). */
const sectionEntry = (draft: Draft, name: string, section: Section, converted: boolean): void => {
  const note = `set for ${section.name} only, applied to every version`
  const renamed = draft.entries.slice(-1).map((last) => ({
    ...last,
    id: `${section.name}/${name}`,
    ...(converted ? { outcome: "approximate" as const, note: [last.note, note].filter(Boolean).join("; ") } : {}),
  }))
  draft.entries.splice(-1, 1, ...renamed)
}

const setting = ({ context, draft }: Run, name: string, value: unknown, section?: Section) => {
  if (name.includes("/")) {
    draft.report({ id: name, outcome: "unconvertible", reason: "custom-function", note: "a rule of a plugin" })
    return
  }
  const { severity, options } = settingOf(value)
  if (severity === undefined) {
    draft.report({ id: name, outcome: "unconvertible", reason: "unsupported-option", note: "an unknown severity" })
    return
  }
  const set = applySetting(context, draft, name, { severity, options })
  if (section !== undefined) sectionEntry(draft, name, section, set.length > 0)
}

const rules = (run: Run, value: unknown, section?: Section): void => {
  if (!isPlainObject(value)) return
  for (const [name, rule] of Object.entries(value))
    if (name.startsWith(CONFIGURABLE_PREFIX)) configurable(run, name, rule, section)
    else setting(run, name, rule, section)
}

/** The native settings of an API's rules (built-in rules only). */
const apiRules = ({ context, draft }: Run, api: string, value: unknown): Record<string, NativeSetting> => {
  const settings: Record<string, NativeSetting> = {}
  if (!isPlainObject(value)) return settings
  for (const [name, rule] of Object.entries(value)) {
    const { severity } = settingOf(rule)
    const targets = context.mapping.rule(draft.tool, name)?.native ?? []
    if (severity === undefined || targets.length === 0) {
      draft.report({
        id: `${name} (api ${api})`,
        outcome: "unconvertible",
        reason:
          name.startsWith(CONFIGURABLE_PREFIX) || severity === undefined
            ? "unsupported-option"
            : "no-native-equivalent",
        note: "a setting of one API",
      })
      continue
    }
    draft.converted.add(name)
    for (const target of targets) settings[target] = severity
  }
  return settings
}

const apis = (run: Run, value: unknown): void => {
  if (!isPlainObject(value)) return
  for (const [name, api] of Object.entries(value)) {
    if (!isPlainObject(api) || typeof api["root"] !== "string") continue
    const settings = apiRules(run, name, api["rules"])
    run.draft.apis.push({
      name,
      entry: api["root"],
      ...(Object.keys(settings).length === 0 ? {} : { rules: settings }),
    })
  }
}

const isRemote = (name: string): boolean => /^https?:\/\//i.test(name)

/** Converts the extends entries of the file at `path` (a root file without them extends the default preset). */
const extendsOf = async (run: Run, path: string, data: Data, seen: Set<string>): Promise<void> => {
  const names = data["extends"] ?? (seen.size === 1 ? [DEFAULT_PRESET] : [])
  for (const name of [names].flat().filter((item: unknown): item is string => typeof item === "string")) {
    if (ASSERTION_PRESETS.some((preset) => preset === name)) applyPreset(run.context, run.draft, name, "recommended")
    else if (isRemote(name))
      run.draft.report({
        id: name,
        outcome: "unconvertible",
        reason: "remote-extends",
        note: "remote configurations are not read",
      })
    else {
      const file = resolve(dirname(path), name)
      if (!seen.has(file)) await convertAssertions(run, file, await readData(run.context, file), seen)
    }
  }
}

/** Converts a configuration file (the file at `path` with its data) into the run's draft. */
export async function convertAssertions(
  run: Run,
  path: string,
  data: unknown,
  seen: Set<string> = new Set(),
): Promise<void> {
  seen.add(path)
  if (!isPlainObject(data)) {
    run.draft.report({
      id: path,
      outcome: "unconvertible",
      reason: "unsupported-option",
      note: "a configuration that is not an object",
    })
    return
  }
  await extendsOf(run, path, data, seen)
  rules(run, data["rules"])
  for (const [name, section] of Object.entries(VERSION_SECTIONS)) {
    const value = data[name]
    if (isPlainObject(value)) rules(run, value["rules"], { name, families: [section.family], formats: section.formats })
  }
  apis(run, data["apis"])
}
