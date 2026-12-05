// `component-name-unique` (C4b, Redocly's rule; natively the same): a schema, parameter, response or request body
// name (the last segment of where it is defined, a file name without its extension for a whole file) is defined at one
// place only. Places are files and pointers as written: the `$ref` as written (F4) gives the files of a multi-file API.
// Options `schemas`, `parameters`, `responses`, `requestBodies` (`off` leaves the type out, a severity name gives the
// type's results that severity: Redocly's `forceSeverity`), `strategy: title`.
// Redocly 2.87.0 `rules/oas3/component-name-unique.ts` (MIT, see NOTICE).

import {
  getProp,
  getString,
  SEVERITY,
  type JsonPath,
  type ModelNode,
  type NativeRuleContext,
  type SeverityLabel,
  type WrittenReference,
} from "@aspec/lint-core"
import { quote } from "../messages.ts"
import {
  implementation,
  isRedocly,
  keysOf,
  option,
  rawNode,
  placePath,
  refPlace as target,
  resolveRef,
  type Place,
} from "./support.ts"
import type { NativeRuleRequest, RuleBody } from "./types.ts"

const TYPES: Readonly<Record<string, string>> = {
  "oas:Schema": "schemas",
  "oas:Parameter": "parameters",
  "oas:Response": "responses",
  "oas:RequestBody": "requestBodies",
}

/** The component kinds as the native message names them. */
const KIND_NAMES: Readonly<Record<string, string>> = {
  "oas:Schema": "Schema",
  "oas:Parameter": "Parameter",
  "oas:Response": "Response",
  "oas:RequestBody": "Request body",
}

/** A name defined at several places: Redocly's list of the other places, natively the first and how many more. */
const notUniqueMessage = (redocly: boolean, kind: string, name: string, others: readonly string[]): string => {
  if (redocly)
    return `Component '${String(TYPES[kind])}/${name}' is not unique. It is also defined at:\n${others.map((item) => `- ${item}`).join("\n")}`
  const count = others.length - 1
  const more = count === 0 ? "" : ` and ${String(count)} other ${count === 1 ? "place" : "places"}`
  return `${String(KIND_NAMES[kind])} name ${quote(name)} is not unique; also defined at ${quote(others[0])}${more}`
}

const UNTITLED = {
  redocly: "Schema must define a `title` when using `strategy: title`. Bundling fails without it.",
  native: 'Schema has no "title", which the "title" naming strategy needs',
}

const escape = (segment: string | number): string => String(segment).replaceAll("~", "~0").replaceAll("/", "~1")

const pointerOf = (path: JsonPath): string => `#/${path.map(escape).join("/")}`

const absolute = (place: Place): string => `${place.source}${place.pointer === "#/" ? "" : place.pointer}`

/** Redocly's component name: the last segment of the absolute pointer, a file name without its extension. */
const nameOf = (place: Place): string => {
  const text = absolute(place)
  const last = text.slice(text.lastIndexOf("/") + 1)
  return /\.(ya?ml|json)$/.test(last) ? last.slice(0, last.lastIndexOf(".")) : last
}

export interface State {
  readonly components: Map<string, Map<string, Place>>
  /** Schemas without a title under `strategy: title`, by absolute location. */
  readonly untitled: Map<string, Place>
}

/** Adds a definition: by its name (the place's own, or the title's), reported at `report` (default: the place). */
const add = (state: State, type: string, place: Place, titled?: { name: string; report: Place }): void => {
  const report = titled?.report ?? place
  const key = `${type}/${titled?.name ?? nameOf(place)}`
  const entry = state.components.get(key) ?? new Map<string, Place>()
  if (!entry.has(absolute(place))) entry.set(absolute(place), report)
  state.components.set(key, entry)
}

/** Redocly's `componentNameFromTitle`: the trimmed title in PascalCase words, other characters as `-`. */
const titleName = (value: unknown): { title: string; name: string } => {
  const raw = getProp(value, "title")
  const title = typeof raw === "string" ? raw.trim() : ""
  const pascal = title
    .split(/\s+/)
    .map((word) => word.replace(/^[a-z]/, (char) => char.toUpperCase()))
    .join("")
  return { title, name: pascal.replace(/[^a-zA-Z0-9.\-_]/g, "-") }
}

const titleStrategy = (request: NativeRuleRequest): boolean => option(request, "strategy") === "title"

/** What the rule reads of the run besides the nodes: the bundle, the entry as written and its file, written `$ref`s. */
export interface Facts {
  readonly root: unknown
  readonly source: string | null
  readonly data: unknown
  writtenRef(path: JsonPath): WrittenReference | undefined
}

/** The facts of a v1 run. */
const factsOf = (context: NativeRuleContext): Facts => ({
  root: context.root,
  source: context.document.source,
  data: context.document.data,
  writtenRef: (path) => context.writtenRef?.(path),
})

/** The place a node of the bundle is defined at: through the `$ref` written at its site, or the bundle path. */
const placeOf = (facts: Facts, path: JsonPath, bundleValue: unknown): Place => {
  const written = facts.writtenRef(path)
  if (written !== undefined) return target(written.source ?? "", written.ref)
  const source = facts.source ?? ""
  const local = getString(bundleValue, "$ref") === undefined ? undefined : resolveRef(facts.root, bundleValue)
  return { source, pointer: pointerOf(local?.path ?? path) }
}

const enabled = (request: NativeRuleRequest, map: string): boolean => option(request, map) !== "off"

/** The components written in the entry (`document.data`: hoisted bundle definitions are not components). */
export const register = (request: NativeRuleRequest, facts: Facts, state: State): void => {
  const components = getProp(facts.data, "components")
  const root = facts.source ?? ""
  for (const [kind, map] of Object.entries(TYPES)) {
    if (!enabled(request, map)) continue
    for (const name of keysOf(getProp(components, map))) {
      const path = ["components", map, name]
      const place = placeOf(facts, path, getProp(getProp(components, map), name))
      // under the title strategy a schema from another file is named by its component key, at the key
      if (titleStrategy(request) && kind === "oas:Schema" && place.source !== root) {
        const site = { source: root, pointer: pointerOf(path) }
        add(state, kind, site, { name, report: site })
      } else add(state, kind, place)
    }
  }
}

/** A reference to a schema under the title strategy: its target named by its title (or listed as untitled). */
const addTitled = (state: State, kind: string, value: unknown, place: Place): void => {
  const { title, name } = titleName(value)
  if (title === "") {
    state.untitled.set(absolute(place), place)
    add(state, kind, place)
  } else
    add(state, kind, place, {
      name,
      report: { ...place, pointer: `${place.pointer === "#/" ? "#" : place.pointer}/title` },
    })
}

/** A definition reached through a `$ref`: the node's kind and value, its site's place and the `$ref` written there. */
export interface Definition {
  readonly kind: string
  readonly value: unknown
  readonly sitePath: JsonPath
  readonly siteValue: unknown
  readonly written: WrittenReference | undefined
}

/** A definition reached through a `$ref` (Redocly's `ref` visitor): by its target, or its title. */
export const define = (request: NativeRuleRequest, facts: Facts, state: State, definition: Definition): void => {
  const { kind, value, written } = definition
  if (!enabled(request, String(TYPES[kind]))) return
  const place = placeOf(facts, definition.sitePath, definition.siteValue)
  const root = facts.source ?? ""
  const away = place.source !== root || (written?.source ?? root) !== root
  if (titleStrategy(request) && kind === "oas:Schema" && away) addTitled(state, kind, value, place)
  else add(state, kind, place)
}

/** A node of a component kind, as the v1 rule visits it. */
const reference = (request: NativeRuleRequest, node: ModelNode, context: NativeRuleContext, state: State): void => {
  const site = rawNode(node)
  const written = context.writtenRef?.(site)
  if (site === node && written === undefined) return
  const definition = { kind: node.kind, value: node.value, sitePath: site.path, siteValue: site.value, written }
  define(request, factsOf(context), state, definition)
}

const isSeverityName = (value: unknown): value is SeverityLabel =>
  typeof value === "string" && Object.hasOwn(SEVERITY, value)

/**
 * Redocly's per-type `forceSeverity`: a type's option set to a severity name (`error`, `warn`, `info`, `hint`) gives
 * the type's results that severity instead of the rule's.
 */
const forced = (request: NativeRuleRequest, map: string): { readonly severity?: SeverityLabel } => {
  const value = option(request, map)
  return isSeverityName(value) ? { severity: value } : {}
}

/** A report of a place in a file of the bundle. */
export interface PlacedReport {
  readonly message: string
  readonly location: { readonly source: string; readonly path: JsonPath }
  readonly severity?: SeverityLabel
}

/** The names defined at several places, and the untitled schemas, after the walk. */
export const notUnique = (request: NativeRuleRequest, state: State, report: (problem: PlacedReport) => void): void => {
  for (const [key, entry] of state.components) {
    if (entry.size < 2) continue
    const [kind = "", name = ""] = key.split(/\/(.*)/s)
    for (const [location, place] of entry) {
      const others = [...entry.keys()].filter((item) => item !== location)
      report({
        message: notUniqueMessage(isRedocly(request), kind, name, others),
        location: { source: place.source, path: placePath(place) },
        ...forced(request, String(TYPES[kind])),
      })
    }
  }
  for (const place of state.untitled.values())
    report({
      message: isRedocly(request) ? UNTITLED.redocly : UNTITLED.native,
      location: { source: place.source, path: placePath(place) },
      ...forced(request, "schemas"),
    })
}

/** The kinds of components the rule collects. */
export const COMPONENT_KINDS = Object.keys(TYPES)

/** A fresh state. */
export const uniqueState = (): State => ({ components: new Map(), untitled: new Map() })

const body = (request: NativeRuleRequest): RuleBody<State> => ({
  on: ["oas:Document", ...COMPONENT_KINDS],
  create: uniqueState,
  check: (node, context, state) => {
    if (node.kind === "oas:Document") register(request, factsOf(context), state)
    else if (enabled(request, String(TYPES[node.kind]))) reference(request, node, context, state)
  },
  finalize: (state, context) =>
    notUnique(request, state, ({ severity, ...problem }) =>
      context.report({ ...problem, ...(severity === undefined ? {} : { severity: SEVERITY[severity] }) }),
    ),
})

export const NAME_UNIQUE_RULES = {
  // each component type: "off" or a severity name (Redocly's `forceSeverity`), absent: on at the rule's severity
  "component-name-unique": implementation("component-name-unique", "component-name-unique", body, {
    schemas: null,
    parameters: null,
    responses: null,
    requestBodies: null,
    strategy: "default",
  }),
}
