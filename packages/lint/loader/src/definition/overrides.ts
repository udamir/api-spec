// spectral-core `Ruleset#fromSource`: the overrides whose `files` match a document's source (relative to the
// ruleset's directory, minimatch with `matchBase`) are merged into the definition, which is compiled again; patterns
// with a JSON Pointer (`a.yaml#/paths`) become location overrides of the rules they name.

import { dirname, posix, relative, sep } from "node:path"
import {
  fromPointer,
  pathToPointer,
  setOwn,
  type JsonPath,
  type LocationOverride,
  type SeverityOrOff,
} from "@api-spec/lint-core"
import { items, members } from "../values.ts"
import { mergeRulesets } from "./merge.ts"
import { spectralSeverity } from "./rule.ts"
import { CompiledRuleset } from "./ruleset.ts"

type Definition = Record<string, unknown>

/** minimatch 3 with `matchBase` (spectral-core's `minimatch`): a pattern without `/` matches the basename. */
export const globMatch = (source: string, pattern: string): boolean =>
  posix.matchesGlob(pattern.includes("/") ? source : posix.basename(source), pattern)

/** `@stoplight/path` `relative(dirname(from), to)` with forward slashes. */
export const relativeTo = (rulesetSource: string, source: string): string =>
  relative(dirname(rulesetSource), source).split(sep).join("/")

/** `@stoplight/json` `extractSourceFromRef`: the part before `#` of a reference that is not local. */
const sourceOfRef = (ref: string): string | null => {
  if (ref.length === 0 || ref.startsWith("#")) return null
  const hash = ref.indexOf("#")
  return hash === -1 ? ref : ref.slice(0, hash)
}

/** The pointer of a pattern that has one (`a.yaml#/info` → `#/info`). */
const pointerOfRef = (ref: string): string => ref.slice(ref.indexOf("#"))

/** Severities per rule, per file pattern, per pointer (spectral-core's `Rule#overrides`). */
export type PointerOverrides = Map<string, Map<string, Map<string, SeverityOrOff>>>

const unknownError = (): Error => new Error("Unknown error. The ruleset is presumably invalid.")

const addPointerRules = (overrides: PointerOverrides, pattern: string, pointer: string, rules: unknown): void => {
  for (const [name, rule] of Object.entries(members(rules))) {
    if (typeof rule === "object" || typeof rule === "boolean") throw unknownError()
    const byPattern = overrides.get(name) ?? new Map<string, Map<string, SeverityOrOff>>()
    overrides.set(name, byPattern)
    const byPointer = byPattern.get(pattern) ?? new Map<string, SeverityOrOff>()
    byPattern.set(pattern, byPointer)
    byPointer.set(pointer, spectralSeverity(rule))
  }
}

/** One file pattern of an override: true when it selects the whole document, pointer patterns recorded. */
const applyPattern = (pattern: string, ruleset: Definition, at: { relative: string; pointers: PointerOverrides }) => {
  const actual = sourceOfRef(pattern) ?? pattern
  if (!globMatch(at.relative, actual)) return false
  if (actual === pattern) return true
  if (!("rules" in ruleset)) throw unknownError()
  addPointerRules(at.pointers, actual, pointerOfRef(pattern), ruleset["rules"])
  return false
}

/** The definition parts of the overrides that apply to `relativeSource`; pointer patterns go to `pointers`. */
const matchingOverrides = (overrides: readonly unknown[], relativeSource: string, pointers: PointerOverrides) =>
  overrides.flatMap((override): Definition[] => {
    // validated: an object with an array of string patterns
    const { files, ...ruleset } = members(override)
    let matched = false
    for (const pattern of items(files))
      if (applyPattern(String(pattern), ruleset, { relative: relativeSource, pointers })) matched = true
    return matched ? [ruleset] : []
  })

export interface SourceRuleset {
  readonly compiled: CompiledRuleset
  readonly pointers: PointerOverrides
}

const mergedDefinition = (definition: Definition, overrides: readonly Definition[]): Definition => {
  const [first, ...rest] = overrides
  if (first === undefined) return definition
  return mergeRulesets(
    definition,
    rest.reduce((left, right) => mergeRulesets(left, right, true), first),
    false,
  )
}

/** The ruleset's and the document's sources, which overrides need; throws as spectral-core does without them. */
export const requiredSources = (
  rulesetSource: string | null,
  source: string | null,
): { readonly ruleset: string; readonly document: string } => {
  if (source === null)
    throw new Error(
      "Document must have some source assigned. If you use Spectral programmatically make sure to pass the source to Document",
    )
  if (rulesetSource === null)
    throw new Error(
      "Ruleset must have some source assigned. If you use Spectral programmatically make sure to pass the source to Ruleset",
    )
  return { ruleset: rulesetSource, document: source }
}

/** spectral-core `fromSource`: the compiled ruleset for a document's source (the ruleset has overrides). */
export const fromSource = (
  compiled: CompiledRuleset,
  at: { readonly overrides: readonly unknown[]; readonly ruleset: string; readonly document: string },
): SourceRuleset => {
  const pointers: PointerOverrides = new Map()
  const overrides = matchingOverrides(at.overrides, relativeTo(at.ruleset, at.document), pointers)
  if (overrides.length === 0 && pointers.size === 0) return { compiled, pointers }
  const { overrides: _overrides, ...definition } = compiled.definition
  const result = new CompiledRuleset(mergedDefinition(definition, overrides), { source: at.ruleset })
  for (const name of pointers.keys()) {
    const rule = Object.hasOwn(result.rules, name) ? result.rules[name] : undefined
    if (rule !== undefined) rule.pointerOverridden = true
  }
  return { compiled: result, pointers }
}

/** A pointer as the path Spectral compares (`pathToPointer` of the result path); undefined when it never matches. */
const pointerPath = (pointer: string): JsonPath | undefined => {
  const path = fromPointer(pointer)
  return pathToPointer(path) === pointer ? path : undefined
}

interface Entry {
  readonly source: string
  readonly path: JsonPath
  readonly rules: Record<string, SeverityOrOff>
}

/** The overrides of one rule and one file pattern, for every source the pattern matches. */
const addEntries = (
  entries: Map<string, Entry>,
  rule: { readonly name: string; readonly pattern: string; readonly pointers: ReadonlyMap<string, SeverityOrOff> },
  sources: readonly string[],
): void => {
  for (const source of sources)
    for (const [pointer, severity] of rule.pointers) {
      const path = pointerPath(pointer)
      if (path === undefined) continue
      const key = JSON.stringify([source, rule.pattern, pointer])
      const entry = entries.get(key) ?? { source, path, rules: {} }
      entries.set(key, entry)
      setOwn(entry.rules, rule.name, severity)
    }
}

/**
 * The location overrides of `pointers` for the documents `sources` (the linted document and the documents it
 * references): one per source, file pattern and pointer, for the sources the pattern matches.
 */
export const locationOverrides = (
  rulesetSource: string,
  pointers: PointerOverrides,
  sources: readonly string[],
): LocationOverride[] => {
  const entries = new Map<string, Entry>()
  for (const [name, byPattern] of pointers)
    for (const [pattern, byPointer] of byPattern) {
      const matching = sources.filter((source) => globMatch(relativeTo(rulesetSource, source), pattern))
      addEntries(entries, { name, pattern, pointers: byPointer }, matching)
    }
  return [...entries.values()]
}
