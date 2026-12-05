// Helpers of the buf lint function tests: ProtoAPI documents written by hand and a runner.

import type { FunctionContext, FunctionResult, JsonPath, RuleFunction } from "@aspec/lint-core"

export interface DocumentParts {
  readonly files?: Record<string, unknown>
  readonly services?: Record<string, unknown>
  readonly messages?: Record<string, unknown>
  readonly enums?: Record<string, unknown>
  readonly extensions?: Record<string, unknown>
}

/** A ProtoAPI 0.1 document. */
export const protoDoc = (parts: DocumentParts): Record<string, unknown> => ({
  protoapi: "0.1",
  ...(parts.files === undefined ? {} : { files: parts.files }),
  ...(parts.services === undefined ? {} : { services: parts.services }),
  components: {
    ...(parts.messages === undefined ? {} : { messages: parts.messages }),
    ...(parts.enums === undefined ? {} : { enums: parts.enums }),
    ...(parts.extensions === undefined ? {} : { extensions: parts.extensions }),
  },
})

/** Runs a rule function on a document root (`context` only when given). */
export const lint = (
  fn: RuleFunction,
  document: unknown,
  options?: unknown,
  context?: Partial<FunctionContext>,
): FunctionResult[] => {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- tests pass partial contexts
  const output = fn(document, options, context as FunctionContext)
  if (output instanceof Promise) throw new Error("buf lint functions are synchronous")
  return [...(output ?? [])]
}

/** Results as `path → message` lines. */
export const lines = (results: readonly FunctionResult[]): string[] =>
  results.map((result) => `${(result.path ?? []).join("/")} → ${result.message}`)

/** A message with fields. */
export const message = (file: string, properties: Record<string, unknown> = {}, extra: object = {}): object => ({
  file,
  type: "object",
  properties,
  ...extra,
})

/** An enum with values (`name → number`). */
export const enumeration = (file: string, values: Record<string, number>, extra: object = {}): object => ({
  file,
  type: "string",
  values: Object.fromEntries(Object.entries(values).map(([name, number]) => [name, { number }])),
  ...extra,
})

/** A method with request and response message names. */
export const method = (request: string, response: string, extra: object = {}): object => ({
  request: { schema: { $ref: `#/components/messages/${request}` } },
  response: { schema: { $ref: `#/components/messages/${response}` } },
  ...extra,
})

export const path = (...segments: (string | number)[]): JsonPath => segments
