// Reference confinement: file references stay inside a root directory, remote references reach only allowed hosts,
// other schemes are refused. A denied reference is not read; the reason is the cause in its `unresolved-reference`
// message.

import { parentOf, resolvePath } from "./paths.ts"

export interface AccessPolicy {
  /** Absolute root directory, or `null` when no file may be read. */
  readonly root: string | null
  /** Allowed hosts, lower case. */
  readonly hosts: ReadonlySet<string>
}

const SCHEME = /^([a-z][a-z0-9+.-]+):/i
const REMOTE = new Set(["http", "https"])

const schemeOf = (id: string): string | undefined => SCHEME.exec(id)?.[1]?.toLowerCase()

const defaultRoot = (entrySource: string | null): string | null =>
  entrySource === null || schemeOf(entrySource) !== undefined ? null : parentOf(resolvePath(entrySource))

/** The access policy of an entry document: the root (default: the entry's directory) and the allowed hosts. */
export const createPolicy = (
  entrySource: string | null,
  options: { readonly root?: string; readonly allowRemote?: readonly string[] },
): AccessPolicy => ({
  root: options.root === undefined ? defaultRoot(entrySource) : resolvePath(options.root),
  hosts: new Set((options.allowRemote ?? []).map((host) => host.toLowerCase())),
})

const isInside = (path: string, root: string): boolean =>
  path === root || path.startsWith(root.endsWith("/") ? root : `${root}/`)

const remoteError = (id: string, policy: AccessPolicy): string | undefined => {
  const url = URL.parse(id)
  if (url !== null && (policy.hosts.has(url.host.toLowerCase()) || policy.hosts.has(url.hostname.toLowerCase())))
    return undefined
  return `Remote reference '${id}' is not allowed: its host is not in the allowed remote hosts`
}

const fileError = (id: string, policy: AccessPolicy): string | undefined => {
  if (policy.root === null) return `File reference '${id}' is not allowed: the document has no root directory`
  return isInside(resolvePath(id), policy.root)
    ? undefined
    : `File reference '${id}' is outside the root '${policy.root}'`
}

/** Why the document `id` must not be read, or `undefined` when it may. */
export const accessError = (id: string, policy: AccessPolicy): string | undefined => {
  const scheme = schemeOf(id)
  if (scheme === undefined) return fileError(id, policy)
  if (REMOTE.has(scheme)) return remoteError(id, policy)
  return `Reference '${id}' uses an unsupported scheme '${scheme}:'`
}
