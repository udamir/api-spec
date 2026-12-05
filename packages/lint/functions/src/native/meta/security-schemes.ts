// Security schemes as the security rules read them: the schemes a document defines, the scopes an OAuth2 scheme
// declares, the requirements of a node and the place a requirement list is written.

import { getProp, getString, isObject, type JsonPath, type ModelNode } from "@aspec/lint-core"
import { followLocal, specVersion } from "./support.ts"

/** The schemes of a document by name: OpenAPI 2.0's `securityDefinitions`, else `components.securitySchemes`. */
export const definedSchemes = (root: unknown): Readonly<Record<string, unknown>> => {
  const schemes = getProp(root, "securityDefinitions") ?? getProp(getProp(root, "components"), "securitySchemes")
  return isObject(schemes) ? schemes : {}
}

/** A scheme of the document by name, its `$ref` followed. */
export const schemeNamed = (root: unknown, name: string): unknown =>
  followLocal(root, getProp(definedSchemes(root), name)).value

/**
 * The scopes an OAuth2 scheme declares: OpenAPI 2.0's `scopes`, the `scopes` of each flow (OpenAPI 3, AsyncAPI 2) or
 * AsyncAPI 3's `availableScopes`; `flows` and each flow may be `$ref`s.
 */
export const declaredScopes = (root: unknown, scheme: unknown): string[] => {
  const flows = followLocal(root, getProp(scheme, "flows")).value
  if (!isObject(flows)) {
    const scopes = getProp(scheme, "scopes")
    return isObject(scopes) ? Object.keys(scopes) : []
  }
  const names = Object.values(flows).flatMap((written) => {
    const flow = followLocal(root, written).value
    const scopes = getProp(flow, "scopes") ?? getProp(flow, "availableScopes")
    return isObject(scopes) ? Object.keys(scopes) : []
  })
  return [...new Set(names)]
}

/** True when a node is a Server's requirement (its holder's list); the holder of a requirement is never a `$ref`. */
export const isServerSecurity = (node: ModelNode): boolean => node.parent()?.kind === "asyncapi:Server"

// OpenAPI 3.2: a requirement name that is not a component name but a URI names a Security Scheme by its URI
const COMPONENT_NAME = /^[a-zA-Z0-9.\-_]+$/
const URI_REFERENCE = /^[\w\-.~:/?#[\]@!$&'()*+,;=%]+$/

/** A requirement name that names a scheme the document does not define (Redocly's exception for 3.2 URIs). */
export const isUndefinedScheme = (root: unknown, name: string): boolean => {
  const schemes = definedSchemes(root)
  const version = specVersion(root)
  // an AsyncAPI scheme without a value (`apiKey:`) defines nothing; OpenAPI's walk still visits it
  if (Object.hasOwn(schemes, name) && (version !== "async2" || schemes[name] != null)) return false
  return !(version === "oas3_2" && !COMPONENT_NAME.test(name) && URI_REFERENCE.test(name))
}

/** An AsyncAPI 3 security list item: where it is written, its `$ref` as the bundle has it and its target. */
export interface SchemeUse {
  readonly path: JsonPath
  readonly ref: string | undefined
  readonly scheme: unknown
  /** Where the scheme is written: the `$ref`'s target in the bundle, or the item itself. */
  readonly schemePath: JsonPath
}

/** The items of an AsyncAPI 3 `security` list of a node. */
export const schemeUses = (node: ModelNode, root: unknown): SchemeUse[] => {
  const list = getProp(node.value, "security")
  if (!Array.isArray(list)) return []
  return list.map((item: unknown, i) => schemeUse(item, [...node.path, "security", i], root))
}

/** An AsyncAPI 3 security list item written at `path`. */
export const schemeUse = (item: unknown, path: JsonPath, root: unknown): SchemeUse => {
  const target = followLocal(root, item)
  return { path, ref: getString(item, "$ref"), scheme: target.value, schemePath: target.path ?? path }
}
