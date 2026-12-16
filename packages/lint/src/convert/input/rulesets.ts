// A ruleset file with `given`/`then` rules: `extends` (built-in presets with their modes, ruleset files read and
// converted in place, packages resolved from the file's directory; URLs are not fetched), `rules` (settings of inherited
// rules, own rules converted to declarative rules), `aliases` and `formats` (given to the own rules), `overrides`
// with `files` (settings per file pattern) and `documentationUrl`.

import { dirname, isAbsolute, resolve } from "node:path"
import { isPlainObject } from "../../core/index.ts"
import { convertGivenThen, type DeclarativeConversion, type RulesetScope } from "../declarative/given-then.ts"
import { EXTENDS_MODES, RULESET_PRESETS, RULESET_SEVERITIES, UNSUPPORTED_SETS } from "../mapping/tools.ts"
import { applySetting } from "../settings/catalog.ts"
import type { ConvertContext } from "../settings/context.ts"
import { ON, type Draft } from "../settings/draft.ts"
import { applyPreset } from "../settings/presets.ts"
import type { NativeSetting } from "../types.ts"
import { readSource } from "./read.ts"

type Data = Readonly<Record<string, unknown>>
type Mode = (typeof EXTENDS_MODES)[number]

/** What converting the files of one ruleset (with its extended files) keeps between them. */
interface RulesetState {
  /** Own rules converted so far: rule name → the native rule names it became. */
  readonly own: Map<string, readonly string[]>
  /** The unconverted rules a kept file must still run: rule name → severity. */
  readonly kept: Map<string, string>
  /** Files read, against cycles. */
  readonly seen: Set<string>
}

/** One conversion of a ruleset: the context, the draft it writes and the state between its files. */
export interface RulesetRun {
  readonly context: ConvertContext
  readonly draft: Draft
  readonly state: RulesetState
}

/** A ruleset file: its path, its data and how it is extended. */
interface RulesetFile {
  readonly path: string
  readonly data: Data
  readonly mode: Mode
}

const isMode = (value: unknown): value is Mode => EXTENDS_MODES.some((mode) => mode === value)

/** An extended ruleset: by name, or inline (the data of a ruleset a JavaScript ruleset extends). */
type Extended = string | Data

const isExtended = (value: unknown): value is Extended => typeof value === "string" || isPlainObject(value)

/** The extends entries of a ruleset as names (or inline rulesets) with modes. */
const extendsEntries = (value: unknown): (readonly [Extended, Mode])[] =>
  [value].flat().flatMap((entry: unknown): (readonly [Extended, Mode])[] => {
    if (isExtended(entry)) return [[entry, "recommended"]]
    if (Array.isArray(entry) && isExtended(entry[0]) && isMode(entry[1])) return [[entry[0], entry[1]]]
    return []
  })

/** The native severity of a setting value (`on` for `true`); undefined for a value that is not a severity. */
export const settingSeverity = (value: unknown): string | undefined => {
  if (value === true) return ON
  return typeof value === "string" || typeof value === "number" || value === false
    ? RULESET_SEVERITIES[String(value)]
    : undefined
}

/** The severity a rule definition runs at under an extends mode. */
const severityUnder = (rule: Data, mode: Mode): string | undefined => {
  if (mode === "off" || (mode === "recommended" && rule["recommended"] === false)) return "off"
  return undefined
}

const isRemote = (name: string): boolean => /^https?:\/\//i.test(name)

const isPath = (name: string): boolean => name.startsWith(".") || isAbsolute(name)

/** Converts one extends entry (the `index`th) of the file at `from`; an inline ruleset is read as part of that file. */
const extendOne = async (
  run: RulesetRun,
  from: string,
  [name, mode]: readonly [Extended, Mode],
  index: number,
): Promise<void> => {
  const { context, draft, state } = run
  if (typeof name !== "string") {
    await convertRuleset(run, `${from}#/extends/${String(index)}`, name, mode)
    return
  }
  if (RULESET_PRESETS.some((preset) => preset === name)) {
    applyPreset(context, draft, name, mode)
    return
  }
  const unsupported = UNSUPPORTED_SETS.find((set) => name.startsWith(set.prefix))
  if (unsupported !== undefined) {
    draft.report({ id: name, outcome: "unconvertible", reason: "out-of-scope", note: unsupported.note })
    return
  }
  if (isRemote(name)) {
    draft.report({ id: name, outcome: "unconvertible", reason: "remote-extends", note: "remote rulesets are not read" })
    return
  }
  // an inline ruleset (`<file>#/extends/<n>`) resolves names from its file's directory
  const directory = dirname(from.replace(/#\/extends\/.*$/s, ""))
  const path = isPath(name) ? resolve(directory, name) : context.io.resolvePackage(name, directory)
  if (path === undefined) {
    draft.report({
      id: name,
      outcome: "unconvertible",
      reason: "unknown-rule",
      note: "a package that is not installed",
    })
    return
  }
  if (state.seen.has(path)) return
  const source = await readSource(context, path)
  await convertRuleset(run, source.path, source.data, mode)
}

/** The scope own rules see: the ruleset's aliases and formats. */
const scopeOf = (data: Data): RulesetScope => ({
  aliases: isPlainObject(data["aliases"]) ? data["aliases"] : {},
  formats: Array.isArray(data["formats"])
    ? data["formats"].filter((item: unknown): item is string => typeof item === "string")
    : undefined,
})

/** A rule's documentation page: its own, else the ruleset's page with the rule's name as anchor. */
const withDocumentation = (name: string, rule: Data, data: Data): Data =>
  rule["documentationUrl"] === undefined && typeof data["documentationUrl"] === "string"
    ? { ...rule, documentationUrl: `${data["documentationUrl"]}#${name}` }
    : rule

/** The severity of an own rule under the file's mode. */
const ownSeverity = (rule: Data, mode: Mode): string =>
  severityUnder(rule, mode) ?? settingSeverity(rule["severity"] ?? "warn") ?? "warn"

/** Writes the declarative rules an own rule became. */
const declarativeRules = (run: RulesetRun, name: string, converted: DeclarativeConversion, off: string | undefined) => {
  const names: string[] = []
  for (const [ruleName, native] of converted.rules) {
    run.draft.rules.set(ruleName, off === undefined ? native : { ...native, severity: off })
    names.push(ruleName)
  }
  run.state.own.set(name, names)
  const [first] = converted.issues
  run.draft.report({
    id: name,
    outcome: first === undefined ? "declarative" : "approximate",
    target: names,
    reason: first?.reason,
    note: converted.issues.map((issue) => issue.note).join("; "),
  })
}

/** Converts an own rule (one with `given`/`then`). */
const ownRule = (run: RulesetRun, file: RulesetFile, name: string, rule: Data): void => {
  const { draft, state } = run
  const converted = convertGivenThen(name, withDocumentation(name, rule, file.data), scopeOf(file.data))
  if ("failure" in converted) {
    draft.report({ id: name, outcome: "unconvertible", reason: converted.failure, note: converted.note })
    state.kept.set(name, ownSeverity(rule, file.mode))
    return
  }
  if ("catalog" in converted) {
    draft.set(converted.catalog, { severity: ownSeverity(rule, file.mode) })
    draft.report({ id: name, outcome: "approximate", target: [converted.catalog], note: converted.note })
    state.own.set(name, [converted.catalog])
    return
  }
  declarativeRules(run, name, converted, severityUnder(rule, file.mode))
}

/** Applies a setting (a severity) to a rule the ruleset inherits; returns the native names it set. */
const inheritedSetting = (run: RulesetRun, name: string, value: unknown): readonly string[] => {
  const { context, draft, state } = run
  const severity = settingSeverity(value)
  if (severity === undefined) {
    draft.report({
      id: name,
      outcome: "unconvertible",
      reason: "unsupported-option",
      note: `the setting ${JSON.stringify(value)}`,
    })
    return []
  }
  const own = state.own.get(name)
  if (own === undefined) {
    const set = applySetting(context, draft, name, { severity })
    if (set.length === 0) state.kept.set(name, severity)
    return set
  }
  for (const native of own) {
    const rule = draft.rules.get(native)
    if (rule === undefined) draft.set(native, { severity })
    else draft.rules.set(native, { ...rule, severity: severity === ON ? rule["severity"] : severity })
  }
  return own
}

/** The native settings of an `overrides` entry's rules. */
const overrideRules = (run: RulesetRun, rules: Data, index: number): Record<string, NativeSetting> => {
  const { context, draft, state } = run
  const settings: Record<string, NativeSetting> = {}
  for (const [name, value] of Object.entries(rules)) {
    const severity = settingSeverity(value)
    const targets = state.own.get(name) ?? context.mapping.rule(draft.tool, name)?.native ?? []
    if (severity === undefined || targets.length === 0) {
      draft.report({
        id: `${name} (overrides ${String(index)})`,
        outcome: "unconvertible",
        reason: severity === undefined ? "unsupported-option" : "no-native-equivalent",
        note: "a setting of an override",
      })
      continue
    }
    for (const target of targets) settings[target] = severity === ON ? context.catalog.severityOf(target) : severity
  }
  return settings
}

/** The files and rules of a plain `overrides` entry; undefined for one with extends or document pointers. */
const plainOverride = (entry: unknown): { files: string[]; rules: Data } | undefined => {
  if (!isPlainObject(entry) || "extends" in entry || !isPlainObject(entry["rules"])) return undefined
  const files: unknown = entry["files"]
  if (!Array.isArray(files)) return undefined
  const names = files.filter((file: unknown): file is string => typeof file === "string" && !file.includes("#"))
  return names.length === files.length ? { files: names, rules: entry["rules"] } : undefined
}

const overrides = (run: RulesetRun, value: unknown): void => {
  if (!Array.isArray(value)) return
  value.forEach((entry: unknown, index) => {
    const plain = plainOverride(entry)
    if (plain === undefined) {
      run.draft.report({
        id: `overrides ${String(index)}`,
        outcome: "unconvertible",
        reason: "unsupported-option",
        note: "an override with extends, document pointers or without files and rules",
      })
      return
    }
    const settings = overrideRules(run, plain.rules, index)
    if (Object.keys(settings).length > 0) run.draft.overrides.push({ files: plain.files, rules: settings })
  })
}

/** Converts a ruleset (the file at `path` with its data) into the run's draft; `mode`: how it is extended. */
export async function convertRuleset(
  run: RulesetRun,
  path: string,
  data: unknown,
  mode: Mode = "recommended",
): Promise<void> {
  run.state.seen.add(path)
  if (!isPlainObject(data)) {
    run.draft.report({
      id: path,
      outcome: "unconvertible",
      reason: "unsupported-option",
      note: "a ruleset that is not an object",
    })
    return
  }
  for (const [index, entry] of extendsEntries(data["extends"]).entries()) await extendOne(run, path, entry, index)
  const file: RulesetFile = { path, data, mode }
  const rules = isPlainObject(data["rules"]) ? data["rules"] : {}
  for (const [name, rule] of Object.entries(rules)) {
    if (isPlainObject(rule) && rule["given"] !== undefined) ownRule(run, file, name, rule)
    else inheritedSetting(run, name, isPlainObject(rule) ? rule["severity"] : rule)
  }
  overrides(run, data["overrides"])
}

/** A fresh state for the ruleset of one input file. */
export const rulesetState = (): RulesetState => ({ own: new Map(), kept: new Map(), seen: new Set() })

export type { RulesetState }
