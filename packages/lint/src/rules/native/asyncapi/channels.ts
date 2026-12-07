// Channel address rules: `no-channel-trailing-slash` (Spectral's `asyncapi-channel-no-trailing-slash`,
// `asyncapi-3-channel-no-trailing-slash`; Redocly's `no-channel-trailing-slash`) and `channels-kebab-case` (Redocly's,
// Redocly CLI 2.87.0, MIT). An address is a 2.x key of the root `channels` or a 3.x channel's `address`. The Redocly
// profile visits every Channel as Redocly's walk does: 2.x component channel keys too, at the place a `$ref` resolves
// to, reported on the key. The tree rule reads 2.x addresses at the document root (a path position) and checks each
// 3.x Channel object once (`once`).

import {
  defineRule,
  getProp,
  isPlainObject,
  type JsonPath,
  type NativeRule,
  type NodeView,
  type RuleContext,
  type RuleDefinition,
} from "../../../core/index.ts"
import { noOptions, portRule, type NativeRuleImplementation, PLAIN } from "../schema/implementation.ts"
import { resolveRef } from "../schema/resolve.ts"
import { specVersionIn } from "../schema/sites.ts"
import { documentOf } from "../schema/tree-sites.ts"
import { REDOCLY_DOCS } from "../schema/values.ts"
import { notCase, quote } from "../messages.ts"

/** A channel address and where to report it (`member`: below the channel, else on the channel's key). */
interface Address {
  readonly address: string
  readonly path: JsonPath
  readonly member: string | undefined
}

const FAMILIES = ["asyncapi"] as const

const entries = (value: unknown): [string, unknown][] => (isPlainObject(value) ? Object.entries(value) : [])

/** 2.x: the keys of the root `channels` (natively), plus the component channels (Redocly), each object once. */
const addresses2 = (root: unknown, vendor: boolean): Address[] => {
  const seen = new Set<unknown>()
  const out: Address[] = []
  const add = (key: string, value: unknown, path: JsonPath): void => {
    const target = resolveRef(root, value, path)
    const located = vendor ? (target.path ?? path) : path
    if (vendor && (target.value === undefined || seen.has(target.value))) return
    seen.add(target.value)
    out.push({ address: key, path: located, member: undefined })
  }
  for (const [key, value] of entries(getProp(root, "channels"))) add(key, value, ["channels", key])
  if (vendor)
    for (const [key, value] of entries(getProp(getProp(root, "components"), "channels")))
      add(key, value, ["components", "channels", key])
  return out
}

/** 3.x: a channel's `address` (a missing or null address is no address). */
const address3 = (value: unknown, path: JsonPath, vendor: boolean): Address[] => {
  const address = getProp(value, "address")
  if (typeof address !== "string") return []
  return [{ address, path, member: vendor ? undefined : "address" }]
}

/** The message for an address (Redocly's wording under its profile), or undefined when it passes. */
type AddressCheck = (address: string, redocly: boolean) => string | undefined

interface ChannelRule {
  readonly name: string
  readonly docs: string
  readonly check: AddressCheck
}

/** Reports below the visited node (the document root or a 3.x Channel): on the address member, else on the key. */
const reportTree = (ctx: RuleContext, list: readonly Address[], say: (address: string) => string | undefined): void => {
  for (const item of list) {
    const message = say(item.address)
    if (message === undefined) continue
    if (item.member !== undefined) ctx.report({ message, path: [item.member] })
    else ctx.report({ message, path: item.path, onKey: true })
  }
}

/** The tree rule: 2.x addresses at the root, each 3.x Channel object once. */
const channelTree = (name: string, vendor: boolean, say: (address: string) => string | undefined): RuleDefinition =>
  defineRule({
    id: name,
    severity: "warn",
    paths: {
      asyncapi: {
        visit: (node: NodeView, ctx: RuleContext) => {
          if (specVersionIn(node.value) !== "async3") reportTree(ctx, addresses2(node.value, vendor), say)
        },
      },
    },
    kinds: ["asyncapi:Channel"],
    once: true,
    visit: (node: NodeView, ctx: RuleContext) => {
      if (specVersionIn(documentOf(node)) === "async3" && isPlainObject(node.value))
        reportTree(ctx, address3(node.value, [], vendor), say)
    },
  })

const channelRule = ({ name, docs, check }: ChannelRule): NativeRuleImplementation => ({
  ...PLAIN,
  families: FAMILIES,
  create: (request): NativeRule => {
    noOptions(name, request.options)
    const vendor = request.profile === "redocly"
    const say = (address: string): string | undefined => check(address, vendor)
    return portRule({
      name,
      families: FAMILIES,
      documentationUrl: `${REDOCLY_DOCS}/async/${docs}`,
      tree: channelTree(name, vendor, say),
    })
  },
})

export const noChannelTrailingSlash = channelRule({
  name: "no-channel-trailing-slash",
  docs: "no-channel-trailing-slash",
  check: (address, redocly) => {
    if (!address.endsWith("/") || address === "/") return undefined
    return redocly
      ? `\`${address}\` should not have a trailing slash.`
      : `Channel address ${quote(address)} ends with a slash`
  },
})

const KEBAB = /^[a-z0-9-.]+$/
const VARIABLE = /^{.+}$/

export const channelsKebabCase = channelRule({
  name: "channels-kebab-case",
  docs: "channels-kebab-case",
  check: (address, redocly) => {
    const segments = address.split(/[/.:]/).filter((segment) => segment !== "")
    if (segments.every((segment) => VARIABLE.test(segment) || KEBAB.test(segment))) return undefined
    return redocly ? `\`${address}\` does not use kebab-case.` : notCase("Channel address", address, "kebab-case")
  },
})
