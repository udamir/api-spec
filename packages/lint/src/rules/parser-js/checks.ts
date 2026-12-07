// parser-js's own rule functions (asyncapi/parser-js `packages/parser/src/ruleset`, Apache-2.0, Copyright 2016-2025
// AsyncAPI Initiative): `checkId` (v2), `unusedSecuritySchemes` (v2) and `operationMessagesUnambiguity` (v3).

import { getProp, isObject, type FunctionResult, type JsonObject } from "../../core/index.ts"
import { SchemaValidator } from "@api-spec/jv"
import { getAllOperations } from "../spectral/asyncapi/operations.ts"
import { mergeTraits } from "../spectral/asyncapi/merge-traits.ts"
import { truthy } from "../spectral/core/basic.ts"
import { checked, defineFunction, type Checked } from "../spectral/define/define.ts"
import type { LiteSchema } from "../spectral/schema-lite/types.ts"
import { read } from "./avro.ts"

/** `checkId`: the message's or operation's id field, its traits merged, must be truthy. */
export const asyncApiParserCheckId = defineFunction(
  {
    name: "checkId",
    input: checked<object>({
      type: "object",
      properties: { traits: { type: "array", items: { type: "object" } } },
    }),
    options: checked<{ readonly idField?: "operationId" | "messageId" }>({
      type: "object",
      properties: { idField: { type: "string", enum: ["operationId", "messageId"] } },
    }),
  },
  (target, options, context) => truthy(getProp(mergeTraits(target), String(options.idField)), null, context),
)

/** `Object.keys` as JavaScript applies it to a security requirement. */
const keysOf = (value: unknown): string[] => {
  if (value === null || value === undefined) throw new TypeError("Cannot convert undefined or null to object")
  return Object.keys(value)
}

/** The scheme names of the security requirements of an object (a server or an operation). */
const requirementNames = (holder: unknown): string[] => {
  const security = read(holder, "security")
  return Array.isArray(security) ? security.flatMap((requirements: unknown) => keysOf(requirements)) : []
}

export const asyncApiParserUnusedSecuritySchemes = defineFunction(
  {
    name: "unusedSecuritySchemes",
    input: checked<{ readonly components: JsonObject; readonly servers?: unknown }>({
      type: "object",
      properties: { components: { type: "object" } },
      required: ["components"],
    }),
    options: null,
  },
  (target) => {
    const schemes = target.components["securitySchemes"]
    if (!isObject(schemes)) return undefined
    const used = new Set<string>()
    if (isObject(target.servers))
      for (const server of Object.values(target.servers)) requirementNames(server).forEach((name) => used.add(name))
    for (const { operation } of getAllOperations(target)) requirementNames(operation).forEach((name) => used.add(name))
    return Object.keys(schemes)
      .filter((name) => !used.has(name))
      .map((name): FunctionResult => ({
        message: "Potentially unused security scheme has been detected in AsyncAPI document.",
        path: ["components", "securitySchemes", name],
      }))
  },
)

const REFERENCE: LiteSchema = { type: "object", properties: { $ref: { type: "string", format: "uri-reference" } } }

const OPERATION_SCHEMA: LiteSchema = {
  type: "object",
  properties: { channel: REFERENCE, messages: { type: "array", items: REFERENCE } },
}

interface Reference {
  readonly $ref?: string
}

let formats: SchemaValidator | undefined

/** The input check of Spectral's `createRulesetFunction` (an Ajv with ajv-formats: `uri-reference` is checked). */
const operationInput: Checked<{ readonly channel?: Reference; readonly messages?: readonly Reference[] }> = {
  schema: OPERATION_SCHEMA,
  is: (value): value is { readonly channel?: Reference; readonly messages?: readonly Reference[] } => {
    formats ??= new SchemaValidator()
    return formats.check(OPERATION_SCHEMA, value) === null
  },
}

export const asyncApiParserOperationMessagesUnambiguity = defineFunction(
  { name: "operationMessagesUnambiguity", input: operationInput, options: null },
  (target, _options, context) => {
    const channel = String(target.channel?.$ref)
    const results: FunctionResult[] = []
    target.messages?.forEach((message, index) => {
      if (message.$ref && !message.$ref.startsWith(`${channel}/messages`))
        results.push({
          message: "Operation message does not belong to the specified channel.",
          path: [...context.path, "messages", index],
        })
    })
    return results
  },
)
