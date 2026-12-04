// Redocly's configurable rules (`rule/<name>` in a version's rules, design 13 §13.4) compiled to native rules by the
// Redocly dialect of `@fast-lint/functions/assert`: one IR rule per id and definition, limited to the spec versions
// the definition is configured for (`rule/x#2` when versions configure one id differently), with the plugins'
// assertion functions in the order Redocly registers them. Rules on Arazzo documents need Arazzo model kinds (C9).

import type { Format, Rule } from "@fast-lint/core"
import {
  REDOCLY_VERSION_FORMATS,
  redoclyRule,
  type RedoclyCustomFunction,
  type RedoclyVersion,
} from "@fast-lint/functions/assert"
import type { ConfigurableRule } from "./cells.ts"
import type { RedoclyPlugin } from "./plugins.ts"

export interface ConfigurableRules {
  /** The IR rules by name. */
  readonly rules: Readonly<Record<string, Rule>>
  readonly formats: readonly Format[]
  readonly notes: readonly string[]
}

const isVersion = (version: string): version is RedoclyVersion => Object.hasOwn(REDOCLY_VERSION_FORMATS, version)

const isObject = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

/** The assertion names of a definition and of its `where` items. */
const assertionNames = (definition: Readonly<Record<string, unknown>>): string[] => {
  const where: readonly unknown[] = Array.isArray(definition["where"]) ? definition["where"] : []
  return [definition, ...where].flatMap((item: unknown) => {
    const assertions = isObject(item) ? item["assertions"] : undefined
    return isObject(assertions) ? Object.keys(assertions) : []
  })
}

/** Plugin assertion functions (`<plugin id>/<name>`) in the order the rules name them (Redocly's registration). */
export const customAssertions = (
  list: readonly ConfigurableRule[],
  plugins: readonly RedoclyPlugin[],
): Map<string, RedoclyCustomFunction> => {
  const custom = new Map<string, RedoclyCustomFunction>()
  for (const name of list.flatMap((rule) => assertionNames(rule.definition))) {
    const [id, fn] = name.split("/")
    const plugin = plugins.find((item) => item.id === id)
    const value = fn !== undefined && plugin !== undefined ? plugin.assertions[fn] : undefined
    if (typeof value === "function" && !custom.has(name))
      custom.set(name, (...args) => Reflect.apply(value, undefined, args) as unknown)
  }
  return custom
}

interface Group {
  readonly id: string
  readonly definition: Readonly<Record<string, unknown>>
  readonly versions: RedoclyVersion[]
}

/** The definitions of each id, with the versions that configure each one alike. */
const groupsOf = (list: readonly ConfigurableRule[]): Group[] => {
  const groups: Group[] = []
  for (const rule of list) {
    if (!isVersion(rule.version)) continue
    const text = JSON.stringify(rule.definition)
    const known = groups.find((group) => group.id === rule.id && JSON.stringify(group.definition) === text)
    if (known === undefined) groups.push({ id: rule.id, definition: rule.definition, versions: [rule.version] })
    else known.versions.push(rule.version)
  }
  return groups
}

/** Compiles the configurable rules; throws `RedoclyAssertionError` for a definition Redocly rejects. */
export const compileConfigurable = (
  list: readonly ConfigurableRule[],
  plugins: readonly RedoclyPlugin[],
): ConfigurableRules => {
  const custom = customAssertions(list, plugins)
  const rules: Record<string, Rule> = {}
  const formats = new Set<Format>()
  const notes = new Set<string>()
  const seen = new Map<string, number>()
  for (const group of groupsOf(list)) {
    const count = (seen.get(group.id) ?? 0) + 1
    seen.set(group.id, count)
    const name = count === 1 ? group.id : `${group.id}#${String(count)}`
    const compiled = redoclyRule({ id: group.id, name, definition: group.definition, versions: group.versions, custom })
    compiled.notes.forEach((note) => notes.add(note))
    if (compiled.rule === undefined) continue
    rules[name] = compiled.rule
    compiled.rule.formats?.forEach((format) => formats.add(format))
  }
  return { rules, formats: [...formats], notes: [...notes] }
}
