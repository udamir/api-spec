// Operations of the API as the security rules see them: the operations of the document's paths (not the requests a
// callback or a webhook describes, which the API sends), their names in messages, and the security requirements that
// apply to them (OpenAPI 3.x 4.8.10 / 2.0 Operation Object `security`: an operation's own list replaces the document's).

import { getArray, isObject, type NodeView } from "../../../core/index.ts"
import { quote } from "../../catalog/messages.ts"

/** An operation of a path of the API. */
export interface ApiOperation {
  /** The HTTP method, lower case. */
  readonly method: string
  /** The path template the operation is under. */
  readonly path: string
  /** The method and path as a message names them: `"GET /pets"`. */
  readonly name: string
}

/** The operation at the node when it is one of the API's paths; undefined for callback and webhook operations. */
export const apiOperation = (node: NodeView): ApiOperation | undefined => {
  const path = node.prop("path")
  const method = node.prop("method")
  if (typeof path !== "string" || typeof method !== "string" || !isObject(node.value)) return undefined
  if (node.parent("oas:Callback") !== undefined) return undefined
  return { method, path, name: quote(`${method.toUpperCase()} ${path}`) }
}

/** The security requirements of an operation: its own `security`, else the document's (none: an empty list). */
export const securityOf = (node: NodeView): readonly unknown[] =>
  getArray(node.value, "security") ?? getArray(node.parent("oas:Document")?.value, "security") ?? []

/** A requirement that names at least one scheme (an empty requirement object allows anonymous access). */
export const isNamedRequirement = (requirement: unknown): boolean =>
  isObject(requirement) && Object.keys(requirement).length > 0

/** At least one requirement names a scheme: a client can authenticate for the operation. */
export const isSecured = (requirements: readonly unknown[]): boolean => requirements.some(isNamedRequirement)

/** A requirement lists scopes (or, from OpenAPI 3.1, roles) for at least one of its schemes. */
export const hasScopes = (requirements: readonly unknown[]): boolean =>
  requirements.some(
    (requirement) =>
      isObject(requirement) && Object.values(requirement).some((scopes) => Array.isArray(scopes) && scopes.length > 0),
  )

/** The methods RFC 9110 section 9.2.1 defines as safe (with QUERY of OpenAPI 3.2): they change no state. */
const SAFE_METHODS: ReadonlySet<string> = new Set(["get", "head", "options", "trace", "query"])

/** The method changes state on the server (any method that is not safe). */
export const isWriteMethod = (method: string): boolean => !SAFE_METHODS.has(method)
