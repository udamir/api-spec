// AsyncAPI rules of Spectral's `spectral:asyncapi` (spectral-rulesets 1.23.1, Apache-2.0) and parser-js's
// (`@asyncapi/parser`, Apache-2.0) that read the resolved tree, ported natively: server and channel address patterns,
// channel parameters and servers, headers schemas, message ids and schema formats. Same results as the vendors' rules,
// with fast-lint's wording.

import {
  getPath,
  getProp,
  isObject,
  isObjectLike,
  isPlainObject,
  type Format,
  type JsonPath,
  type Segment,
} from "@aspec/lint-core"
import { aas2, aas2_4, aas2_5, aas2_6, aas3 } from "@aspec/lint-model"
import { parseUrlVariables } from "../../shared/url-variables.ts"
import type { NativeRuleImplementation } from "../types.ts"
import { member, members, placesAt, type Place } from "./resolved.ts"
import {
  documentRule,
  fieldOf,
  implementation,
  isAsyncApi3,
  type Check,
  type Position,
  type Run,
  type Step,
} from "./support.ts"

const ASYNCAPI = ["asyncapi"] as const
const VALUE = '#{{print("value")}}'

/** A check of the document (the model engine's) and the positions of the same check (the tree engine's). */
interface Checked {
  readonly check: Check
  readonly positions: readonly Position[]
}

/** A rule without options on AsyncAPI documents of `formats`. */
const asyncApiRule = (name: string, formats: readonly Format[], spec: Checked | Check): NativeRuleImplementation =>
  implementation(ASYNCAPI, {}, () =>
    documentRule({ name, families: ASYNCAPI, formats, ...(typeof spec === "function" ? { check: spec } : spec) }),
  )

/** A check of each place the chains reach. */
const atPlaces = (
  chains: readonly (readonly Step[])[],
  check: (run: Run, place: Place, key: Segment | undefined) => void,
): Checked => ({
  check: (run) => {
    for (const steps of chains)
      for (const place of placesAt(run.root, run.document, steps)) check(run, place, place.path.at(-1))
  },
  positions: chains.map((steps) => ({ steps, check })),
})

/** One check per major version. */
const byVersion = (v2: Checked, v3: Checked): Checked => ({
  check: (run) => {
    if (isAsyncApi3(run)) v3.check(run)
    else v2.check(run)
  },
  positions: [
    ...v2.positions.map((position) => ({ ...position, when: (run: Run) => !isAsyncApi3(run) })),
    ...v3.positions.map((position) => ({ ...position, when: isAsyncApi3 })),
  ],
})

/** Reports each string the steps reach that matches `pattern` (Spectral's `pattern` with `notMatch`). */
const stringsMatching = (pattern: RegExp, message: string, ...chains: (readonly Step[])[]): Checked =>
  atPlaces(chains, (run, place) => {
    if (typeof place.value === "string" && pattern.test(place.value)) run.report(place.path, message)
  })

/** Reports each channel `address` (3.x, Spectral's field on `$.channels.*`) that matches `pattern`. */
const addressesMatching = (pattern: RegExp, message: string): Checked =>
  atPlaces([["channels", "*"]], (run, channel) => {
    const address = fieldOf(run, channel, "address")
    if (typeof address.value === "string" && pattern.test(address.value)) run.report(address.path, message)
  })

/**
 * Reports each key of the root `channels` that matches `pattern` (2.x: the address is the key; Spectral's `@key`
 * field, which reads a `channels` that is not an object as the value itself).
 */
const keysMatching = (pattern: RegExp, message: string): Checked => {
  const atChannels = (run: Run, channels: Place): void => {
    if (typeof channels.value === "string" && pattern.test(channels.value)) run.report(channels.path, message)
  }
  const atChannel = (run: Run, channel: Place, key: Segment | undefined): void => {
    if (pattern.test(String(key))) run.report(channel.path, message)
  }
  return {
    check: (run) => {
      const channels = member(run.root, run.document, "channels")
      if (channels === undefined) return
      if (!isObjectLike(channels.value)) return atChannels(run, channels)
      for (const channel of members(run.root, channels)) atChannel(run, channel, channel.key)
    },
    positions: [
      { steps: ["channels"], check: atChannels },
      { steps: ["channels", "*"], check: atChannel },
    ],
  }
}

const EMPTY = /{}/

export const serverNoEmptyVariable = asyncApiRule(
  "server-no-empty-variable",
  [aas2, aas3],
  byVersion(
    stringsMatching(EMPTY, `Server URL ${VALUE} has an empty variable "{}"`, ["servers", "*", "url"]),
    stringsMatching(
      EMPTY,
      `Server {{property}} ${VALUE} has an empty variable "{}"`,
      ["servers", "*", "host"],
      ["servers", "*", "pathname"],
    ),
  ),
)

export const channelNoEmptyParameter = asyncApiRule(
  "channel-no-empty-parameter",
  [aas2, aas3],
  byVersion(
    keysMatching(EMPTY, 'Channel address "{{property}}" has an empty parameter "{}"'),
    addressesMatching(EMPTY, `Channel address ${VALUE} has an empty parameter "{}"`),
  ),
)

const QUERY_OR_FRAGMENT = /[?#]/

export const channelNoQueryNorFragment = asyncApiRule(
  "channel-no-query-nor-fragment",
  [aas2, aas3],
  byVersion(
    keysMatching(QUERY_OR_FRAGMENT, 'Channel address "{{property}}" contains "?" or "#"'),
    addressesMatching(QUERY_OR_FRAGMENT, `Channel address ${VALUE} contains "?" or "#"`),
  ),
)

// ---------------------------------------------------------------------------------------------------------------
// channel-parameters
// ---------------------------------------------------------------------------------------------------------------

/** `"a"`, `"a" and "b"`, `"a", "b" and "c"` (names as written). */
const quotedNames = (names: readonly string[]): string => {
  const items = names.map((name) => `"${name}"`)
  return items.length === 1 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.slice(-1).join("")}`
}

/** The variables of a channel's address (its `address`, else its key), or none. */
const addressVariables = (run: Run, channel: Place, key: string): string[] => {
  const address = member(run.root, channel, "address")?.value ?? key
  return typeof address === "string" ? parseUrlVariables(address) : []
}

/** The variables `parameters` lacks, in one report (Spectral's message lists them joined with ", "). */
const reportAbsent = (run: Run, parameters: Place, absent: readonly string[]): void => {
  // the native wording splits the joined names again
  const names = absent.join(", ").split(", ")
  const one = names.length === 1
  const subject = one ? "Channel parameter" : "Channel parameters"
  run.report(parameters.path, `${subject} ${quotedNames(names)} ${one ? "is" : "are"} not defined in "parameters"`)
}

/** `asyncApiChannelParameters` on a channel with a `parameters` object: the address's variables are its keys. */
const checkChannelParameters = (run: Run, channel: Place, key: string): void => {
  const parameters = member(run.root, channel, "parameters")
  if (parameters === undefined || !isObject(parameters.value) || !isObject(channel.value)) return
  const variables = addressVariables(run, channel, key)
  if (variables.length === 0) return
  const defined = Object.keys(parameters.value)
  const absent = variables.filter((name) => !defined.includes(name))
  if (absent.length > 0) reportAbsent(run, parameters, absent)
  for (const parameter of members(run.root, parameters))
    if (!variables.includes(String(parameter.key)))
      run.report(parameter.path, `Channel parameter "${String(parameter.key)}" is not used in the address`)
}

export const channelParameters = asyncApiRule("channel-parameters", [aas2, aas3], {
  check: (run) => {
    for (const steps of [["channels"], ["components", "channels"]])
      for (const container of placesAt(run.root, run.document, steps))
        for (const channel of members(run.root, container)) checkChannelParameters(run, channel, String(channel.key))
  },
  positions: [
    ["channels", "*"],
    ["components", "channels", "*"],
  ].map((steps) => ({
    steps,
    check: (run, channel, key) => {
      checkChannelParameters(run, channel, String(key))
    },
  })),
})

// ---------------------------------------------------------------------------------------------------------------
// channel-servers (2.x)
// ---------------------------------------------------------------------------------------------------------------

/** A channel `asyncApi2ChannelServers` accepts: an object whose `servers`, if any, is an array of strings. */
const channelServers = (run: Run, channel: Place): Place[] | undefined => {
  if (!isObject(channel.value)) return undefined
  const servers = member(run.root, channel, "servers")
  if (servers === undefined) return []
  if (!Array.isArray(servers.value)) return undefined
  const items = members(run.root, servers)
  return items.every((item) => typeof item.value === "string") ? items : undefined
}

/**
 * The channels' server lists when the document is `asyncApi2ChannelServers`' input (an object whose `servers` is an
 * object and whose `channels` is an object of channels `channelServers` accepts); undefined when it is not, or has
 * no `channels`.
 */
const serverLists = (run: Run, servers: Place | undefined): Place[][] | undefined => {
  const channels = member(run.root, run.document, "channels")
  if (!isObject(run.document.value) || (servers !== undefined && !isObject(servers.value))) return undefined
  if (channels === undefined || !isObject(channels.value)) return undefined
  const lists: Place[][] = []
  for (const channel of members(run.root, channels)) {
    const list = channelServers(run, channel)
    if (list === undefined) return undefined
    lists.push(list)
  }
  return lists
}

/** 2.x: `asyncApi2ChannelServers` on the resolved document. */
const channelServers2: Check = (run) => {
  const servers = member(run.root, run.document, "servers")
  const lists = serverLists(run, servers)
  if (lists === undefined) return
  const names = isObject(servers?.value) ? Object.keys(servers.value) : []
  const message = `Server ${VALUE} is not defined in the root "servers"`
  for (const item of lists.flat()) if (!names.includes(String(item.value))) run.report(item.path, message)
}

const ROOT_SERVER = /#\/servers\//

/** The members of a value as written (no reference followed). */
const writtenMembers = (value: unknown): [string | number, unknown][] => {
  if (Array.isArray(value)) return value.map((item: unknown, i) => [i, item])
  return isObjectLike(value) ? Object.keys(value).map((key) => [key, getProp(value, key)]) : []
}

/**
 * 3.x: Spectral's rule on the document as written (`$.channels.*`, field `$.servers.*.$ref`, pattern `#/servers/`):
 * each channel server reference points into the root `servers`. Only places the entry writes (as Spectral lints it).
 */
const channelServers3: Check = (run) => {
  const message = `Channel server ${VALUE} does not reference a server of the root "servers"`
  const report = (path: JsonPath, value: unknown): void => {
    if (typeof value === "string" && !ROOT_SERVER.test(value) && getPath(run.entry, path) !== undefined)
      run.report(path, message)
  }
  for (const [key, channel] of writtenMembers(getProp(run.root, "channels"))) {
    if (!isObjectLike(channel)) report(["channels", key], channel)
    else
      for (const [i, server] of writtenMembers(getProp(channel, "servers")))
        report(["channels", key, "servers", i, "$ref"], getProp(server, "$ref"))
  }
}

export const channelServersRule = asyncApiRule("channel-servers", [aas2, aas3], (run) => {
  if (isAsyncApi3(run)) channelServers3(run)
  else channelServers2(run)
})

// ---------------------------------------------------------------------------------------------------------------
// headers-schema-type-object
// ---------------------------------------------------------------------------------------------------------------

/** Spectral's schema `{ type: object, properties: { type: { enum: [object] } }, required: [type] }`. */
const headersProblem = (run: Run, headers: Place): Place | undefined => {
  if (!isObject(headers.value)) return headers
  const type = member(run.root, headers, "type")
  if (type === undefined) return headers
  return type.value === "object" ? undefined : type
}

const HEADERS_V2 = [
  ["components", "messageTraits", "*", "headers"],
  ["components", "messages", "*", "headers"],
  ["channels", "*", ["publish", "subscribe"], "message", "headers"],
  ["channels", "*", ["publish", "subscribe"], "message", "traits", "*", "headers"],
]

const HEADERS_V3 = [
  ["components", "messageTraits", "*", "headers"],
  ["components", "messages", "*", "headers"],
  ["channels", "*", "messages", "*", "headers"],
  ["channels", "*", "messages", "*", "traits", "*", "headers"],
]

const checkHeaders = (run: Run, headers: Place): void => {
  const problem = headersProblem(run, headers)
  if (problem !== undefined) run.report(problem.path, 'Headers schema is not of type "object"')
}

export const headersSchemaTypeObject = asyncApiRule(
  "headers-schema-type-object",
  [aas2, aas3],
  byVersion(atPlaces(HEADERS_V2, checkHeaders), atPlaces(HEADERS_V3, checkHeaders)),
)

// ---------------------------------------------------------------------------------------------------------------
// payload-unsupported-schemaFormat
// ---------------------------------------------------------------------------------------------------------------

const SCHEMA_FORMAT_V2 = [
  ["components", "messageTraits", "*"],
  ["components", "messages", "*"],
  ["channels", "*", ["publish", "subscribe"], "message"],
]

const SCHEMA_FORMAT_V3 = [
  ["components", "messages", "*", "payload"],
  ["channels", "*", "messages", "*", "payload"],
]

const checkSchemaFormat = (run: Run, owner: Place): void => {
  const format = fieldOf(run, owner, "schemaFormat")
  if (format.value !== undefined)
    run.report(format.path, `Schema format ${VALUE} is not validated; only the default schema format is`)
}

export const payloadUnsupportedSchemaFormat = asyncApiRule(
  "payload-unsupported-schemaFormat",
  [aas2, aas3],
  byVersion(atPlaces(SCHEMA_FORMAT_V2, checkSchemaFormat), atPlaces(SCHEMA_FORMAT_V3, checkSchemaFormat)),
)

// ---------------------------------------------------------------------------------------------------------------
// Message ids (2.x)
// ---------------------------------------------------------------------------------------------------------------

/** The messages `getAllMessages` finds: each operation's message, or each plain object of its `oneOf`. */
const allMessages = (run: Run): Place[] =>
  placesAt(run.root, run.document, ["channels", "*", ["subscribe", "publish"], "message"]).flatMap((message) => {
    if (!isPlainObject(message.value)) return []
    const oneOf = member(run.root, message, "oneOf")
    if (oneOf === undefined || !Array.isArray(oneOf.value)) return [message]
    return members(run.root, oneOf).filter((item) => isPlainObject(item.value))
  })

/** The id of a message: the last trait's string `messageId`, else its own, where it is written. */
const messageIdOf = (run: Run, message: Place): Place | undefined => {
  const traits = member(run.root, message, "traits")
  if (traits !== undefined && Array.isArray(traits.value))
    for (const trait of members(run.root, traits).toReversed()) {
      const id = isPlainObject(trait.value) ? member(run.root, trait, "messageId") : undefined
      if (typeof id?.value === "string") return id
    }
  const own = member(run.root, message, "messageId")
  return typeof own?.value === "string" ? own : undefined
}

/**
 * The input `asyncApi2MessageIdUniqueness` accepts: its schema constrains only channels named `subscribe` and
 * `publish` (properties of the `channels` map), whose `message` must match exactly one of two object schemas.
 */
const acceptsMessages = (run: Run): boolean => {
  const channels = member(run.root, run.document, "channels")
  if (channels === undefined) return true
  if (!isObject(channels.value)) return false
  return ["subscribe", "publish"].every((name) => {
    const operation = member(run.root, channels, name)
    if (operation === undefined) return true
    if (!isObject(operation.value)) return false
    const message = member(run.root, operation, "message")
    if (message === undefined) return true
    const oneOf = member(run.root, message, "oneOf")
    // `{ type: object }` and `{ type: object, properties: { oneOf: { type: array } } }`: exactly one must match
    return isObject(message.value) && oneOf !== undefined && !Array.isArray(oneOf.value)
  })
}

export const messageMessageIdUniqueness = asyncApiRule("message-messageId-uniqueness", [aas2], (run) => {
  if (!isObject(run.document.value) || !acceptsMessages(run)) return
  const seen = new Set<string>()
  for (const message of allMessages(run)) {
    const id = messageIdOf(run, message)
    if (id === undefined) continue
    const text = String(id.value)
    if (seen.has(text)) run.report(id.path, `Message ID ${VALUE} is not unique`)
    else seen.add(text)
  }
})

/** The truthiness of a message's `messageId` with its traits merged (JSON Merge Patch, parser-js's `checkId`). */
const mergedIdIsTruthy = (run: Run, message: Place, traits: readonly Place[]): boolean => {
  let id = member(run.root, message, "messageId")?.value
  for (const trait of traits) {
    const value = member(run.root, trait, "messageId")
    if (value !== undefined) id = isPlainObject(value.value) ? {} : value.value
  }
  return Boolean(id)
}

/** The resolved traits when they are an array of objects (`checkId`'s input), else undefined. */
const traitsOf = (run: Run, message: Place): Place[] | undefined => {
  const traits = member(run.root, message, "traits")
  if (traits === undefined) return []
  if (!Array.isArray(traits.value)) return undefined
  const items = members(run.root, traits)
  return items.every((item) => isObject(item.value)) ? items : undefined
}

const OPERATIONS = [["channels"], ["components", "channels"]]

/** The places parser-js's `asyncapi2-message-messageId` checks. */
const idMessages = (run: Run): Place[] => {
  const out: Place[] = []
  for (const steps of OPERATIONS)
    for (const operation of placesAt(run.root, run.document, [...steps, "*", ["publish", "subscribe"]])) {
      const message = member(run.root, operation, "message")
      if (message === undefined || message.value === null) continue
      const oneOf = isObject(message.value) ? member(run.root, message, "oneOf") : undefined
      // `@.oneOf == void 0`: no `oneOf`, or a null one
      if (oneOf === undefined || oneOf.value === null) out.push(message)
      if (oneOf !== undefined) out.push(...members(run.root, oneOf))
    }
  return [...out, ...placesAt(run.root, run.document, ["components", "messages", "*"])]
}

export const messageMessageId = asyncApiRule("message-messageId", [aas2_6, aas2_5, aas2_4], (run) => {
  for (const message of idMessages(run)) {
    if (!isObject(message.value)) continue
    const traits = traitsOf(run, message)
    if (traits !== undefined && !mergedIdIsTruthy(run, message, traits))
      run.report(message.path, 'Message has no "messageId"')
  }
})
