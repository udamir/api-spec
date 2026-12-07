// spectral-rulesets' AsyncAPI functions on document structure: channel parameters and servers, unique message and
// operation ids, security requirements.

import { isPlainObject, type FunctionResult, type JsonObject, type Segment } from "../../../core/index.ts"
import { checked, defineFunction } from "../define/define.ts"
import type { LiteSchema } from "../schema-lite/types.ts"
import { parseUrlVariables } from "../shared/url-variables.ts"
import { getAllMessages, getAllOperations } from "./operations.ts"

export const asyncApiChannelParameters = defineFunction(
  {
    name: "asyncApiChannelParameters",
    input: checked<{ readonly parameters: object; readonly address?: unknown }>({
      type: "object",
      properties: { parameters: { type: "object" } },
      required: ["parameters"],
    }),
    options: null,
  },
  (target, _options, context) => {
    const address = target.address ?? context.path[context.path.length - 1]
    const parameters = typeof address === "string" ? parseUrlVariables(address) : []
    if (parameters.length === 0) return undefined
    const defined = Object.keys(target.parameters)
    const results: FunctionResult[] = []
    const missing = parameters.filter((name) => !defined.includes(name))
    if (missing.length > 0)
      results.push({
        message: `Not all channel's parameters are described with "parameters" object. Missed: ${missing.join(", ")}.`,
        path: [...context.path, "parameters"],
      })
    for (const name of defined.filter((key) => !parameters.includes(key)))
      results.push({
        message: `Channel's "parameters" object has redundant defined "${name}" parameter.`,
        path: [...context.path, "parameters", name],
      })
    return results
  },
)

export const asyncApi2ChannelServers = defineFunction(
  {
    name: "asyncApi2ChannelServers",
    input: checked<{
      readonly servers?: object
      readonly channels?: Readonly<Record<string, { readonly servers?: readonly string[] }>>
    }>({
      type: "object",
      properties: {
        servers: { type: "object" },
        channels: {
          type: "object",
          additionalProperties: {
            type: "object",
            properties: { servers: { type: "array", items: { type: "string" } } },
          },
        },
      },
    }),
    options: null,
  },
  (target) => {
    const results: FunctionResult[] = []
    if (target.channels === undefined) return results
    const names = Object.keys(target.servers ?? {})
    for (const [address, channel] of Object.entries(target.channels))
      channel.servers?.forEach((server, i) => {
        if (!names.includes(server))
          results.push({
            message: 'Channel contains server that are not defined on the "servers" object.',
            path: ["channels", address, "servers", i],
          })
      })
    return results
  },
)

/** The id of a message or operation: the last trait's, else its own, with its relative path. */
const idOf = (object: JsonObject, name: string): { readonly id: string; readonly path: Segment[] } | undefined => {
  const traits = object["traits"]
  if (Array.isArray(traits))
    for (let i = traits.length - 1; i >= 0; i--) {
      const trait: unknown = traits[i]
      const id = isPlainObject(trait) ? trait[name] : undefined
      if (typeof id === "string") return { id, path: ["traits", i, name] }
    }
  const own = object[name]
  return typeof own === "string" ? { id: own, path: [name] } : undefined
}

const duplicates = (
  items: readonly { readonly path: Segment[]; readonly object: JsonObject }[],
  name: string,
  message: string,
): FunctionResult[] => {
  const results: FunctionResult[] = []
  const seen = new Set<string>()
  for (const item of items) {
    const found = idOf(item.object, name)
    if (found === undefined) continue
    if (seen.has(found.id)) results.push({ message, path: [...item.path, ...found.path] })
    else seen.add(found.id)
  }
  return results
}

const operationSchema = (message: LiteSchema | null): LiteSchema => ({
  type: "object",
  properties: {
    channels: {
      type: "object",
      properties: {
        subscribe: message === null ? { type: "object" } : { type: "object", properties: { message } },
        publish: message === null ? { type: "object" } : { type: "object", properties: { message } },
      },
    },
  },
})

const MESSAGE: LiteSchema = {
  oneOf: [{ type: "object" }, { type: "object", properties: { oneOf: { type: "array" } } }],
}

export const asyncApi2MessageIdUniqueness = defineFunction(
  { name: "asyncApi2MessageIdUniqueness", input: checked<object>(operationSchema(MESSAGE)), options: null },
  (target) =>
    duplicates(
      getAllMessages(target).map(({ path, message }) => ({ path, object: message })),
      "messageId",
      '"messageId" must be unique across all the messages.',
    ),
)

export const asyncApi2OperationIdUniqueness = defineFunction(
  { name: "asyncApi2OperationIdUniqueness", input: checked<object>(operationSchema(null)), options: null },
  (target) =>
    duplicates(
      getAllOperations(target).map(({ path, operation }) => ({ path, object: operation })),
      "operationId",
      '"operationId" must be unique across all the operations.',
    ),
)
