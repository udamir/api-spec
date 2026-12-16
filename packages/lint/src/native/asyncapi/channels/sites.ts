// The channels whose address the channel rules read. AsyncAPI 2.x: each key of the root Channels Object is the
// channel's name, a relative path that is an RFC 6570 URI template (§ Channels Object); a Channel Item that is a `$ref`
// is skipped (its address is the key, its members are elsewhere), and the keys of `components.channels` are component
// names, not addresses. AsyncAPI 3.x: a Channel Object's `address` (null or absent: unknown or dynamic, nothing to
// check), at the root and in `components.channels`; a channel that is a Reference Object is read at its target.

import { isPlainObject, type JsonObject, type NodeView, type PathTree, type Visitor } from "../../../core/index.ts"

/** A channel with a written address. */
export interface ChannelSite {
  /** The channel's address (2.x: its key). */
  readonly address: string
  /** The channel object. */
  readonly channel: JsonObject
  /** Where the address is written, below the channel's node (`[]` for a 2.x key, `["address"]` for 3.x). */
  readonly at: readonly string[]
}

/** The channel at a node of `channels` or `components.channels`; undefined for a reference or an unknown address. */
export const channelSite = (node: NodeView): ChannelSite | undefined => {
  const channel = node.value
  if (!isPlainObject(channel) || typeof channel["$ref"] === "string") return undefined
  if (node.version === "async2") {
    const inRoot = node.path.length === 2
    return inRoot && typeof node.key === "string" ? { address: node.key, channel, at: [] } : undefined
  }
  const address = channel["address"]
  return typeof address === "string" ? { address, channel, at: ["address"] } : undefined
}

/** A path tree that runs the visitor at every channel of the root and of the components. */
export const channelPaths = (visit: Visitor): PathTree => ({
  "/channels": { "/*": { visit } },
  "/components": { "/channels": { "/*": { visit } } },
})
