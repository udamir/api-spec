// The AsyncAPI half of `operation-security-required` (Redocly's async2 and async3 `security-defined`): an operation
// is secured by its own or a trait's non-empty `security`, or by every server it runs on (its channel's servers, else
// all of the document's servers) having one.

import { getProp, isObject, type JsonPath, type ModelNode, type NativeRuleContext } from "@aspec/lint-core"
import { followLocal, type SpecVersion } from "./support.ts"

const hasSecurity = (node: unknown): boolean => {
  const security = getProp(node, "security")
  return Array.isArray(security) && security.length > 0
}

/** Redocly's `isAsyncOperationSecured`: its own security, or a trait's. */
const securedItself = (root: unknown, operation: unknown): boolean => {
  if (hasSecurity(operation)) return true
  const traits = getProp(operation, "traits")
  return Array.isArray(traits) && traits.some((trait: unknown) => hasSecurity(followLocal(root, trait).value))
}

const securedByServers = (root: unknown, servers: readonly unknown[]): boolean =>
  servers.length > 0 && servers.every((server) => hasSecurity(followLocal(root, server).value))

const rootServers = (root: unknown): unknown[] => {
  const servers = followLocal(root, getProp(root, "servers")).value
  return isObject(servers) ? Object.values(servers) : []
}

interface Unsecured {
  readonly at: ModelNode
  readonly path: JsonPath
}

/** The servers an AsyncAPI 2 channel runs on: those it names, else all of the document's. */
const serversOf = (channel: unknown, servers: unknown): unknown[] => {
  const listed = getProp(channel, "servers")
  const names: unknown[] =
    Array.isArray(listed) && listed.length > 0 ? listed : isObject(servers) ? Object.keys(servers) : []
  return names.map((key) => (typeof key === "string" ? getProp(servers, key) : undefined))
}

const async2 = (root: unknown): JsonPath[] => {
  const channels = getProp(root, "channels")
  if (!isObject(channels)) return []
  const servers = followLocal(root, getProp(root, "servers")).value
  const paths: JsonPath[] = []
  for (const [name, written] of Object.entries(channels)) {
    const channel = followLocal(root, written)
    const applicable = serversOf(channel.value, servers)
    for (const action of ["publish", "subscribe"]) {
      const operation = getProp(channel.value, action)
      if (!isObject(operation) || securedItself(root, operation) || securedByServers(root, applicable)) continue
      paths.push([...(channel.path ?? ["channels", name]), action])
    }
  }
  return paths
}

const channelServers = (root: unknown, operation: unknown): unknown[] => {
  const channel = followLocal(root, getProp(operation, "channel")).value
  const servers = getProp(channel, "servers")
  return Array.isArray(servers) && servers.length > 0 ? servers : rootServers(root)
}

const async3 = (root: unknown): JsonPath[] => {
  const operations = followLocal(root, getProp(root, "operations"))
  if (!isObject(operations.value)) return []
  const base = operations.path ?? ["operations"]
  return Object.entries(operations.value).flatMap(([name, written]) => {
    const operation = followLocal(root, written).value
    if (!isObject(operation) || securedItself(root, operation)) return []
    return securedByServers(root, channelServers(root, operation)) ? [] : [[...base, name]]
  })
}

/** Where the operations of an AsyncAPI document are that no security covers. */
export const unsecuredPaths = (root: unknown, version: SpecVersion): JsonPath[] =>
  version === "async3" ? async3(root) : async2(root)

/** The operations of an AsyncAPI document that no security covers. */
export const asyncUnsecured = (document: ModelNode, context: NativeRuleContext, version: SpecVersion): Unsecured[] =>
  unsecuredPaths(context.root, version).map((path) => ({ at: document, path }))
