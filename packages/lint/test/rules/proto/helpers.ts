// Helpers of the buf lint function tests: ProtoAPI documents written by hand and a runner, which also runs the rule's
// tree-rule port (stage T6) on the tree engine and checks that it reports the same results.

import {
  defineRule,
  type DocumentView,
  type FunctionContext,
  type FunctionResult,
  type JsonPath,
  type Options,
  type RuleFunction,
} from "../../../src/core/index.ts"
import { runTree, Sink, treeRule } from "../../../src/engine/tree/index.ts"
import { builtinTree } from "../../../src/kinds/index.ts"
import { expect } from "vite-plus/test"
import { BUF_LINT_RULES } from "../../../src/rules/buf/table.ts"
import { BUF_TREE_RULES } from "../../../src/rules/buf/tree/index.ts"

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

/** Results as sorted `path → message` lines. */
const sortedLines = (results: readonly FunctionResult[]): string[] =>
  results.map((result) => `${(result.path ?? []).join("/")} → ${result.message}`).sort()

/** The results of a buf rule's tree-rule port on a document; undefined for a function that is no buf rule's. */
export const runPort = (
  fn: RuleFunction,
  document: unknown,
  options?: unknown,
  view?: DocumentView,
): FunctionResult[] | undefined => {
  const spec = Object.values(BUF_LINT_RULES).find((item) => item.function === fn)
  const port = spec === undefined ? undefined : BUF_TREE_RULES[spec.id]
  if (port === undefined) return undefined
  const sink = new Sink()
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- tests pass options as the functions take them
  const ruleOptions = (options ?? {}) as Options
  runTree({
    rules: [{ ...treeRule(defineRule({ ...port([]), id: "port" })), options: ruleOptions }],
    tree: builtinTree("protoapi 0"),
    root: document,
    sink,
    sinkTree: "model-raw",
    // the bundle's facts: where the module's paths are written, as the document view has them
    ...(view === undefined
      ? {}
      : {
          bundle: {
            source: null,
            data: document,
            bundled: false,
            writtenRef: () => undefined,
            unresolved: () => [],
            range: (path: JsonPath) => view.getRangeForJsonPath(path, false),
          },
        }),
  })
  return sink.results.map((result) => ({ message: result.message, path: result.path }))
}

/** Runs a rule function on a document root (`context` only when given); its port must report the same. */
export const lint = (
  fn: RuleFunction,
  document: unknown,
  options?: unknown,
  context?: Partial<FunctionContext>,
): FunctionResult[] => {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- tests pass partial contexts
  const output = fn(document, options, context as FunctionContext)
  if (output instanceof Promise) throw new Error("buf lint functions are synchronous")
  const port = runPort(fn, document, options, context?.document)
  if (port !== undefined) expect(sortedLines(port)).toEqual(sortedLines(output ?? []))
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
