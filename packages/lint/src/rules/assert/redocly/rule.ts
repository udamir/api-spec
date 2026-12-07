// A Redocly configurable rule (`rule/<name>` of `redocly.yaml`: subject, locators, `where`, assertions, message,
// severity; Redocly CLI 2.87.0 `rules/common/assertions/`, MIT) compiled to a native rule of the IR: kind subscriptions
// for the subject type in each spec version the rule is configured for, the subjects, the `where` chain, and Redocly's
// problems grouped by location with its message placeholders, at Redocly's locations (missing members kept, keys).

import {
  getProp,
  type JsonPath,
  type ModelNode,
  type NativeReport,
  type NativeRule,
  type NativeRuleContext,
} from "../../../core/index.ts"
import { aas2, aas3, arazzo1, oas2, oas3_0, oas3_1, oas3_2 } from "../../../model/index.ts"
import {
  applyAssertions,
  getAssertsToApply,
  keyPredicates,
  propertiesOf,
  RedoclyAssertionError,
  type CustomAssertions,
} from "./apply.ts"
import { pointerPath, type Location } from "./location.ts"
import type { RedoclyVersion } from "./positions.ts"
import { located, passes, subjectsOf, subscriptions, whereHolds, type Compiled } from "./subjects.ts"
import type { AssertionDefinition, AssertResult } from "./types.ts"
import { isPlainObject } from "./utils.ts"
import type { Typed, WalkEnv } from "./walk.ts"

/** The formats of Redocly's spec versions. */
export const VERSION_FORMATS = {
  oas2,
  oas3_0,
  oas3_1,
  oas3_2,
  async2: aas2,
  async3: aas3,
  arazzo1,
} as const

export interface RedoclyRuleInput {
  /** The rule id (`rule/<name>`), the result code. */
  readonly id: string
  /** The IR rule's name (default: the id; `rule/x#2` when one id has different definitions per version). */
  readonly name?: string
  readonly definition: unknown
  /** The spec versions the definition is configured for. */
  readonly versions: readonly RedoclyVersion[]
  /** Plugin assertion functions, in Redocly's registration order. */
  readonly custom?: CustomAssertions
}

/** A compiled definition: the IR rule (none when its severity is `off`) and what it cannot do. */
export interface RedoclyRuleCompilation {
  readonly rule: NativeRule | undefined
  readonly notes: readonly string[]
}

/** A validated definition with the object it was written as. */
interface Written extends Compiled {
  readonly raw: Readonly<Record<string, unknown>>
}

const compileDefinition = (raw: unknown, id: string, custom: CustomAssertions | undefined): Written => {
  const subject = isPlainObject(raw) ? raw["subject"] : undefined
  if (!isPlainObject(raw) || !isPlainObject(subject) || typeof subject["type"] !== "string")
    throw new RedoclyAssertionError(`${id}: 'type' (String) is required`)
  if (!isPlainObject(raw["assertions"])) throw new RedoclyAssertionError(`${id}: 'assertions' (Object) is required`)
  const definition: AssertionDefinition = {
    subject: { ...subject, type: subject["type"] },
    assertions: raw["assertions"],
  }
  return {
    raw,
    definition,
    predicates: keyPredicates(definition.subject),
    asserts: getAssertsToApply(definition, id, custom),
  }
}

const PLACEHOLDERS = ["problems", "assertionName", "nodeType", "key", "property", "file", "pointer"] as const

type Placeholders = Readonly<Record<(typeof PLACEHOLDERS)[number], string>>

/** Redocly's `interpolateMessagePlaceholders`. */
export const interpolate = (message: string, values: Placeholders): string =>
  PLACEHOLDERS.reduce((text, name) => text.split(`{{${name}}}`).join(values[name]), message)

/** Redocly's `getFilenameFromPath`. */
export const fileName = (ref: string): string => ref.split(/[/\\]/).at(-1) || ref

/** Problems at one place. */
interface Group {
  readonly location: Location
  readonly messages: (string | undefined)[]
}

/** Redocly's `groupProblemsByLocation` (problems without a location are dropped). */
const groups = (problems: readonly AssertResult[]): Group[] => {
  const byPointer = new Map<string, Group>()
  for (const { location, message } of problems) {
    if (location === undefined) continue
    const group = byPointer.get(location.absolutePointer) ?? { location, messages: [] }
    group.messages.push(message)
    byPointer.set(location.absolutePointer, group)
  }
  return [...byPointer.values()]
}

/** Redocly's `getProblemsMessage`. */
const problemsText = ({ messages }: Group): string =>
  messages.length === 1 ? messages.join("") : messages.map((message) => `\n- ${message ?? ""}`).join("")

const rootOf = (node: ModelNode): ModelNode => {
  let current = node
  for (let parent = current.parent(); parent !== undefined; parent = current.parent()) current = parent
  return current
}

/** A Redocly location as a native report's place. */
const placeOf = (location: Location, node: ModelNode): Pick<NativeReport, "at" | "path" | "location" | "onKey"> => {
  const path: JsonPath = pointerPath(location.pointer)
  const onKey = location.reportOnKey === true
  if (location.source.file === true) return { location: { source: location.source.absoluteRef, path }, onKey }
  return { at: rootOf(node), path, onKey }
}

/** The spec version of the document (the rule's formats let the engine run it on these versions only). */
const versionOf = (context: NativeRuleContext, versions: readonly RedoclyVersion[]): RedoclyVersion | undefined => {
  const formats = context.document.formats
  return versions.find((version) => formats?.has(VERSION_FORMATS[version]) === true)
}

interface Parts {
  readonly id: string
  readonly subject: Written
  readonly merged: Compiled | undefined
  readonly chain: readonly Compiled[]
  readonly message: string
  /** The definition's `suggest` (Redocly's "Did you mean" lines). */
  readonly suggest: readonly string[]
}

const report = (parts: Parts, subject: Typed, context: NativeRuleContext): void => {
  const problems = applyAssertions(parts.subject.definition, parts.subject.asserts, subject)
  for (const group of groups(problems)) {
    const message = interpolate(parts.message, {
      problems: problemsText(group),
      assertionName: parts.id,
      nodeType: parts.subject.definition.subject.type,
      property: propertiesOf(parts.subject.definition).join(", "),
      key: String(subject.key ?? ""),
      pointer: subject.location.pointer,
      file: fileName(subject.location.source.absoluteRef),
    })
    const suggest = parts.suggest.length === 0 ? {} : { suggest: parts.suggest }
    context.report({ message, ...placeOf(group.location, subject.holder), ...suggest })
  }
}

/** The subject passes its locators, the `where` item on its own type and the ancestors' `where` chain. */
const selected = (parts: Parts, env: WalkEnv, subject: Typed, fromMember: boolean): boolean =>
  located(parts.subject, subject) &&
  (parts.merged === undefined || passes(parts.merged, subject)) &&
  whereHolds(env, subject, parts.chain, fromMember)

const check =
  (parts: Parts, versions: readonly RedoclyVersion[]) =>
  (node: ModelNode, context: NativeRuleContext): void => {
    const version = versionOf(context, versions)
    /* v8 ignore next -- the engine runs the rule on its formats only */
    if (version === undefined) return
    const env: WalkEnv = {
      root: context.root,
      bundle: { absoluteRef: context.document.source ?? "" },
      version,
      writtenRef: (path) => context.writtenRef?.(path),
    }
    const type = parts.subject.definition.subject.type
    for (const subject of subjectsOf(env, node, type))
      if (selected(parts, env, subject, subject.member)) report(parts, subject, context)
  }

const SEVERITIES: Readonly<Record<string, 0 | 1>> = { error: 0, warn: 1 }

/** The parts of a definition: the subject, its `where` items (the last one on the subject's type merged into it). */
const partsOf = (input: RedoclyRuleInput): Parts => {
  const { id, definition, custom } = input
  const subject = compileDefinition(definition, id, custom)
  const where: readonly unknown[] = Array.isArray(subject.raw["where"]) ? subject.raw["where"] : []
  const chain = where.map((item: unknown, index) =>
    compileDefinition(item, `${id} -> where -> [${String(index)}]`, custom),
  )
  const last = chain.at(-1)
  const merged = last?.definition.subject.type === subject.definition.subject.type ? last : undefined
  const levels = [...(merged === undefined ? chain : chain.slice(0, -1)), subject]
  // Redocly's walker takes `any` only as the outermost visitor of a rule.
  if (levels.slice(1).some((level) => level.definition.subject.type === "any"))
    throw new RedoclyAssertionError("any() is allowed only on top level")
  const properties = propertiesOf(subject.definition).join(", ")
  const fallback = `${id} failed because the ${subject.definition.subject.type} ${properties} didn't meet the assertions: {{problems}}`
  const written = subject.raw["message"]
  const suggest: unknown = subject.raw["suggest"]
  return {
    id,
    subject,
    merged,
    chain: merged === undefined ? chain : chain.slice(0, -1),
    message: typeof written === "string" && written !== "" ? written : fallback.replace(/ +/g, " "),
    suggest: Array.isArray(suggest) ? suggest.filter((item): item is string => typeof item === "string") : [],
  }
}

/** What a compiled configurable rule was compiled from (`aspec lint convert` writes it back as `dialect: redocly`). */
export interface RedoclySource {
  readonly id: string
  readonly definition: Readonly<Record<string, unknown>>
  readonly versions: readonly RedoclyVersion[]
  /** The definition calls plugin assertion functions. */
  readonly custom: boolean
}

/** True when the definition or a `where` item names a plugin assertion (`<plugin>/<name>`). */
const usesPlugins = (definition: Readonly<Record<string, unknown>>): boolean => {
  const where = definition["where"]
  const items: readonly unknown[] = Array.isArray(where) ? [definition, ...(where as readonly unknown[])] : [definition]
  return items.some((item) => {
    const assertions = getProp(item, "assertions")
    return isPlainObject(assertions) && Object.keys(assertions).some((name) => name.includes("/"))
  })
}

/** Sources by the rule's `on` list (IR rules are copied by settings and layers; the list stays the same object). */
const sources = new WeakMap<object, RedoclySource>()

/** The source of a native rule `redoclyRule` compiled, else undefined. */
export const redoclySource = (rule: NativeRule): RedoclySource | undefined =>
  rule.on === undefined ? undefined : sources.get(rule.on)

/** Compiles a configurable rule; throws `RedoclyAssertionError` with Redocly's message for a definition it rejects. */
export const redoclyRule = (input: RedoclyRuleInput): RedoclyRuleCompilation => {
  const parts = partsOf(input)
  const raw = parts.subject.raw
  const type = parts.subject.definition.subject.type
  const on = subscriptions(type, input.versions)
  const notes =
    on.length === 0
      ? [`${input.id}: subject type "${type}" has no node in the linted formats: the rule reports nothing`]
      : []
  const severity = typeof raw["severity"] === "string" ? raw["severity"] : "error"
  if (severity === "off" || on.length === 0) return { rule: undefined, notes }
  const reference = raw["reference"]
  const rule: NativeRule = {
    type: "native",
    name: input.name ?? input.id,
    code: input.id,
    description: null,
    message: null,
    severity: SEVERITIES[severity] ?? 0,
    recommended: true,
    formats: input.versions.map((version) => VERSION_FORMATS[version]),
    documentationUrl: typeof reference === "string" ? reference : null,
    locations: { missingMember: "member", keys: true },
    on,
    needs: "raw",
    options: {},
    families: null,
    check: check(parts, input.versions),
  }
  sources.set(on, {
    id: input.id,
    definition: raw,
    versions: input.versions,
    custom: usesPlugins(raw),
  })
  return { rule, notes }
}
