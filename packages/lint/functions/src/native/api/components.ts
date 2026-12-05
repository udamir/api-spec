// Components (C4b): `no-unused-components` (natively merged: every component map, security schemes counted by
// requirement names, a `$ref` anywhere counts, as a prefix; Redocly: the OpenAPI 3 maps its walk registers, used by
// references at typed positions and discriminator mappings, schemas extending a discriminator exempt).
// Redocly 2.87.0 `rules/oas3/no-unused-components.ts` (MIT, see NOTICE).

import {
  escapePointerToken,
  fromPointer,
  getPath,
  getProp,
  getString,
  isObject,
  isObjectLike,
  type JsonPath,
} from "@aspec/lint-core"
import { unused } from "../messages.ts"
import { reportAt } from "./schemas.ts"
import {
  asyncApiMajor,
  facetOn,
  implementation,
  isRedocly,
  keysOf,
  oasVersion,
  refTarget,
  resolveRef,
} from "./support.ts"
import type { NativeRuleRequest, RuleBody } from "./types.ts"
import { xWebhooksModel } from "./x-webhooks.ts"

const pathKey = (path: JsonPath): string => JSON.stringify(path.map(String))

const UNUSED = (name: string): string => `Component: "${name}" is never used.`
const UNUSED_SCHEME = (name: string): string => `Security scheme: "${name}" is never used.`

// ---------------------------------------------------------------- Redocly

const REDOCLY_MAPS = ["schemas", "parameters", "responses", "examples", "requestBodies", "headers", "mediaTypes"]

interface RedoclyComponent {
  readonly name: string
  readonly path: JsonPath
  readonly exempt: boolean
}

export interface RedoclyState {
  readonly used: Set<string>
  readonly schemes: Set<string>
}

/** A schema whose `allOf` names a schema with a discriminator by `$ref` (Redocly never reports it). */
const extendsDiscriminator = (root: unknown, schema: unknown): boolean => {
  const allOf = getProp(schema, "allOf")
  return (
    Array.isArray(allOf) &&
    (allOf as unknown[]).some(
      (branch) =>
        getString(branch, "$ref") !== undefined &&
        getProp(resolveRef(root, branch)?.value, "discriminator") !== undefined,
    )
  )
}

const redoclyComponents = (root: unknown): RedoclyComponent[] => {
  const components = getProp(root, "components")
  return REDOCLY_MAPS.flatMap((map) =>
    keysOf(getProp(components, map)).flatMap((name): RedoclyComponent[] => {
      const value = getProp(getProp(components, map), name)
      const target =
        getString(value, "$ref") === undefined ? { value, path: ["components", map, name] } : resolveRef(root, value)
      if (target === undefined) return []
      return [{ name, path: target.path, exempt: map === "schemas" && extendsDiscriminator(root, target.value) }]
    }),
  )
}

/** A node a collector reads: its value, key and place. */
export interface Member {
  readonly value: unknown
  readonly key: string | number | undefined
  readonly path: JsonPath
}

/** A schema's or parameter's `example`, a schema's `default` or an enum value: data, not a Reference Object. */
const isData = (node: Member): boolean => {
  const container = node.path.at(-2)
  return (
    node.key === "example" ||
    (node.key === "default" && container !== "examples" && container !== "responses") ||
    container === "enum"
  )
}

/** Marks the final target of a `$ref` written at a node (a Reference node, a 3.1 schema with siblings). */
export const markReference = (node: Member, root: unknown, used: Set<string>): void => {
  // `example`, `default` and enum values are data, not Reference Objects
  if (getString(node.value, "$ref") === undefined || isData(node)) return
  const target = resolveRef(root, node.value)
  if (target !== undefined) used.add(pathKey(target.path))
}

/** Marks the schemas a discriminator's mapping names. */
export const markMapping = (discriminator: unknown, root: unknown, used: Set<string>): void => {
  const mapping = getProp(discriminator, "mapping")
  for (const name of keysOf(mapping)) {
    const value = getProp(mapping, name)
    const target =
      typeof value === "string" && refTarget(root, value) !== undefined ? resolveRef(root, { $ref: value }) : undefined
    if (target !== undefined) used.add(pathKey(target.path))
  }
}

/** A component report below the document's root. */
export interface ComponentReport {
  readonly message: string
  readonly path: JsonPath
  readonly onKey: true
}

/** Redocly's components no reference, mapping or requirement uses, after the walk. */
export const redoclyUnused = (root: unknown, state: RedoclyState, report: (problem: ComponentReport) => void): void => {
  if (oasVersion(root) === undefined || oasVersion(root) === "oas2") return
  // Redocly walks OpenAPI 3.0 `x-webhooks` (a vendor behaviour): references there use components too
  const shim = xWebhooksModel(root)
  shim?.visit((node) => markReference(node, shim.data, state.used))
  const reported = new Map<string, RedoclyComponent>()
  for (const component of redoclyComponents(root)) reported.set(pathKey(component.path), component)
  for (const [key, component] of reported)
    if (!state.used.has(key) && !component.exempt)
      report({ message: UNUSED(component.name), path: component.path, onKey: true })
  for (const name of keysOf(getProp(getProp(root, "components"), "securitySchemes")))
    if (!state.schemes.has(name))
      report({ message: UNUSED_SCHEME(name), path: ["components", "securitySchemes", name], onKey: true })
}

/** The kinds Redocly's collector reads. */
export const REDOCLY_KINDS = [
  "oas:Reference",
  "oas:Schema",
  "oas:Parameter",
  "oas:Response",
  "oas:Example",
  "oas:RequestBody",
  "oas:Header",
  "oas:MediaType",
  "oas:Discriminator",
  "oas:SecurityRequirement",
]

const redoclyBody = (): RuleBody<RedoclyState> => ({
  on: REDOCLY_KINDS,
  create: () => ({ used: new Set(), schemes: new Set() }),
  check: (node, context, state) => {
    if (node.kind === "oas:Discriminator") markMapping(node.value, context.root, state.used)
    else if (node.kind === "oas:SecurityRequirement") keysOf(node.value).forEach((name) => state.schemes.add(name))
    else markReference(node, context.root, state.used)
  },
  finalize: (state, context) => redoclyUnused(context.root, state, (problem) => context.report(problem)),
})

// ---------------------------------------------------------------- native

/** A key of a path (JSON pointer tokens, so distinct paths have distinct keys). */
const tokenKey = (prefix: string, segment: unknown): string => `${prefix}/${escapePointerToken(String(segment))}`

/**
 * The keys of every prefix of every reference: a component is used when its path is one of them (a `$ref` to it or
 * below it). One set lookup per component instead of comparing each component with every reference.
 */
const usedPrefixes = (refs: readonly JsonPath[]): Set<string> => {
  const keys = new Set<string>([""])
  for (const ref of refs) {
    let key = ""
    for (const segment of ref) keys.add((key = tokenKey(key, segment)))
  }
  return keys
}

/** Every `$ref` of the bundle (extensions and examples included) and discriminator mapping values, as pointers. */
const referenced = (root: unknown): JsonPath[] => {
  const refs: JsonPath[] = []
  const stack: unknown[] = [root]
  const seen = new Set<unknown>()
  while (stack.length > 0) {
    const value = stack.pop()
    if (!isObjectLike(value) || seen.has(value)) continue
    seen.add(value)
    const mapping = getProp(value, "propertyName") === undefined ? undefined : getProp(value, "mapping")
    for (const ref of [getString(value, "$ref"), ...(isObject(mapping) ? Object.values(mapping) : [])])
      if (typeof ref === "string" && ref.startsWith("#")) refs.push(fromPointer(ref))
    for (const key of Object.keys(value)) stack.push(getProp(value, key))
  }
  return refs
}

/** The security requirement names of a document: OpenAPI and AsyncAPI 2 requirements anywhere. */
const requirementNames = (root: unknown): Set<string> => {
  const names = new Set<string>()
  const stack: unknown[] = [root]
  while (stack.length > 0) {
    const value = stack.pop()
    if (!isObjectLike(value)) continue
    const security = getProp(value, "security")
    if (Array.isArray(security))
      for (const requirement of security as unknown[])
        if (isObject(requirement)) Object.keys(requirement).forEach((name) => names.add(name))
    for (const key of Object.keys(value)) stack.push(getProp(value, key))
  }
  return names
}

interface ComponentMap {
  readonly path: JsonPath
  readonly facet: string
}

const nativeMaps = (root: unknown): ComponentMap[] => {
  const version = oasVersion(root)
  if (version === "oas2")
    return [
      { path: ["definitions"], facet: "schemas" },
      { path: ["parameters"], facet: "schemas" },
      { path: ["responses"], facet: "schemas" },
      { path: ["securityDefinitions"], facet: "securitySchemes" },
    ]
  const components = getProp(root, "components")
  if (version === undefined)
    return ["schemas", "servers", "securitySchemes"].map((map) => ({ path: ["components", map], facet: map }))
  return keysOf(components).map((map) => ({
    path: ["components", map],
    facet: map === "securitySchemes" ? "securitySchemes" : "schemas",
  }))
}

const isUsed = (path: JsonPath, used: ReadonlySet<string>): boolean =>
  used.has(path.reduce<string>((key, segment) => tokenKey(key, segment), ""))

/** What uses components: every local `$ref` (and mapping value) as a path, and the security requirement names. */
export interface Uses {
  readonly refs: readonly JsonPath[]
  readonly requirements: ReadonlySet<string>
}

/** Natively: every component map's members no `$ref` (as a prefix), mapping or security requirement uses. */
export const nativeUnused = (
  request: NativeRuleRequest,
  root: unknown,
  uses: Uses,
  report: (problem: ComponentReport) => void,
): void => {
  const used = usedPrefixes(uses.refs)
  const requirements = uses.requirements
  const async3 = asyncApiMajor(root, "3.")
  for (const map of nativeMaps(root).filter((item) => facetOn(request, item.facet))) {
    const scheme = map.facet === "securitySchemes"
    for (const name of keysOf(getPath(root, map.path))) {
      const path = [...map.path, name]
      if (isUsed(path, used) || (scheme && !async3 && requirements.has(name))) continue
      report({ message: unused(scheme ? "Security scheme" : "Component", name), path, onKey: true })
    }
  }
}

const nativeBody = (request: NativeRuleRequest): RuleBody => ({
  on: ["Api"],
  families: ["openapi", "asyncapi"],
  check: (node, context) => {
    const root = context.root
    const uses = { refs: referenced(root), requirements: requirementNames(root) }
    nativeUnused(request, root, uses, (problem) => reportAt(context, node, problem))
  },
})

export const COMPONENT_RULES = {
  "no-unused-components": implementation("no-unused-components", "no-unused-components", (request) =>
    isRedocly(request) ? redoclyBody() : nativeBody(request),
  ),
}
