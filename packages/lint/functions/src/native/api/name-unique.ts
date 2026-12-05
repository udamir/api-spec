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
  type NativeReport,
  type NativeRuleContext,
  type Severity,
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

interface State {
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

const titled = (request: NativeRuleRequest, node: ModelNode): boolean =>
  titleStrategy(request) && node.kind === "oas:Schema"

/** The place a node of the bundle is defined at: through the `$ref` written at its site, or the bundle path. */
const placeOf = (context: NativeRuleContext, path: JsonPath, bundleValue: unknown): Place => {
  const written = context.writtenRef?.(path)
  if (written !== undefined) return target(written.source ?? "", written.ref)
  const source = context.document.source ?? ""
  const local = getString(bundleValue, "$ref") === undefined ? undefined : resolveRef(context.root, bundleValue)
  return { source, pointer: pointerOf(local?.path ?? path) }
}

const enabled = (request: NativeRuleRequest, map: string): boolean => option(request, map) !== "off"

/** The components written in the entry (`document.data`: hoisted bundle definitions are not components). */
const register = (request: NativeRuleRequest, context: NativeRuleContext, state: State): void => {
  const components = getProp(context.document.data, "components")
  const root = context.document.source ?? ""
  for (const [kind, map] of Object.entries(TYPES)) {
    if (!enabled(request, map)) continue
    for (const name of keysOf(getProp(components, map))) {
      const path = ["components", map, name]
      const place = placeOf(context, path, getProp(getProp(components, map), name))
      // under the title strategy a schema from another file is named by its component key, at the key
      if (titleStrategy(request) && kind === "oas:Schema" && place.source !== root) {
        const site = { source: root, pointer: pointerOf(path) }
        add(state, kind, site, { name, report: site })
      } else add(state, kind, place)
    }
  }
}

/** A reference to a schema under the title strategy: its target named by its title (or listed as untitled). */
const addTitled = (state: State, node: ModelNode, place: Place): void => {
  const { title, name } = titleName(node.value)
  if (title === "") {
    state.untitled.set(absolute(place), place)
    add(state, node.kind, place)
  } else
    add(state, node.kind, place, {
      name,
      report: { ...place, pointer: `${place.pointer === "#/" ? "#" : place.pointer}/title` },
    })
}

/** A definition reached through a `$ref` (Redocly's `ref` visitor): by its target, or its title. */
const reference = (request: NativeRuleRequest, node: ModelNode, context: NativeRuleContext, state: State): void => {
  const site = rawNode(node)
  const written = context.writtenRef?.(site)
  if (site === node && written === undefined) return
  const place = placeOf(context, site.path, site.value)
  const root = context.document.source ?? ""
  const away = place.source !== root || (written?.source ?? root) !== root
  if (titled(request, node) && away) addTitled(state, node, place)
  else add(state, node.kind, place)
}

const SEVERITIES: ReadonlyMap<string, Severity> = new Map(Object.entries(SEVERITY))

/**
 * Redocly's per-type `forceSeverity`: a type's option set to a severity name (`error`, `warn`, `info`, `hint`) gives
 * the type's results that severity instead of the rule's.
 */
const forced = (request: NativeRuleRequest, map: string): Pick<NativeReport, "severity"> => {
  const value = option(request, map)
  const severity = typeof value === "string" ? SEVERITIES.get(value) : undefined
  return severity === undefined ? {} : { severity }
}

const body = (request: NativeRuleRequest): RuleBody<State> => ({
  on: ["oas:Document", ...Object.keys(TYPES)],
  create: () => ({ components: new Map(), untitled: new Map() }),
  check: (node, context, state) => {
    if (node.kind === "oas:Document") register(request, context, state)
    else if (enabled(request, String(TYPES[node.kind]))) reference(request, node, context, state)
  },
  finalize: (state, context) => {
    for (const [key, entry] of state.components) {
      if (entry.size < 2) continue
      const [kind = "", name = ""] = key.split(/\/(.*)/s)
      for (const [location, place] of entry) {
        const others = [...entry.keys()].filter((item) => item !== location)
        context.report({
          message: notUniqueMessage(isRedocly(request), kind, name, others),
          location: { source: place.source, path: placePath(place) },
          ...forced(request, String(TYPES[kind])),
        })
      }
    }
    for (const place of state.untitled.values())
      context.report({
        message: isRedocly(request) ? UNTITLED.redocly : UNTITLED.native,
        location: { source: place.source, path: placePath(place) },
        ...forced(request, "schemas"),
      })
  },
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
