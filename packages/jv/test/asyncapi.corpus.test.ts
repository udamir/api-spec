// Differential test on real AsyncAPI documents: the AsyncAPI document schema check (asyncApiDocumentSchema's
// `schema` call with allErrors and its prepareResults) and the message example checks
// (asyncApi2MessageExamplesValidation's `schema` calls) must give Spectral's results. Skips without the corpus.

import { existsSync, readdirSync, readFileSync } from "node:fs"
import { createRequire } from "node:module"
import { join } from "node:path"
import { describe, expect, it } from "vite-plus/test"
import { isObject, type Segment } from "../src/base.ts"
import { messageExampleResults } from "../src/internal.ts"
import { SchemaValidator, type AjvError, type SchemaResult } from "../src/index.ts"

const require = createRequire(import.meta.url)
const CORPUS =
  process.env["FAST_LINT_CORPUS"] ?? "/Users/damiryusipov/devProjects/jsProjects/github/speclint-poc/corpus/cache"

const { Resolver } = require("@stoplight/json-ref-resolver")
const { parse: parseYaml } = require("@stoplight/yaml")
const formats = require("@stoplight/spectral-formats")
const {
  getSchema,
  prepareResults,
} = require("@stoplight/spectral-rulesets/dist/asyncapi/functions/asyncApiDocumentSchema")
const { schema: spectralSchema } = require("@stoplight/spectral-functions")
const messageExamples =
  require("@stoplight/spectral-rulesets/dist/asyncapi/functions/asyncApi2MessageExamplesValidation").default
const { mergeTraits } = require("@stoplight/spectral-rulesets/dist/asyncapi/functions/utils/mergeTraits")

const documents = (): string[] => (existsSync(CORPUS) ? readdirSync(CORPUS).filter((f) => f.startsWith("aas-")) : [])

const formatSet = (doc: Record<string, unknown>): Set<unknown> => {
  const all = Object.entries(formats).filter(([name]) => /^aas\d/.test(name))
  return new Set(all.filter(([, f]) => (f as (d: unknown) => boolean)(doc)).map(([, f]) => f))
}

const normalize = (results: readonly SchemaResult[] | undefined): string =>
  JSON.stringify((results ?? []).map((r) => ({ message: r.message, path: r.path.map(String) })))

/** Message objects with examples in an AsyncAPI 2 document (asyncApi2MessageExamplesValidation's targets). */
const messages = (doc: unknown): { path: Segment[]; message: Record<string, unknown> }[] => {
  const out: { path: Segment[]; message: Record<string, unknown> }[] = []
  const channels = isObject(doc) ? doc["channels"] : undefined
  if (!isObject(channels)) return out
  for (const [address, channel] of Object.entries(channels)) {
    for (const op of ["subscribe", "publish"]) {
      const operation = isObject(channel) ? channel[op] : undefined
      const message = isObject(operation) ? operation["message"] : undefined
      if (isObject(message) && Array.isArray(message["examples"]))
        out.push({ path: ["channels", address, op, "message"], message })
    }
  }
  return out
}

describe.skipIf(documents().length === 0)("AsyncAPI checks on the corpus", () => {
  it("returns Spectral's results for the document schema and message examples", async () => {
    let checks = 0
    let kernelChecks = 0
    const diffs: string[] = []
    for (const file of documents()) {
      const text = readFileSync(join(CORPUS, file), "utf8")
      const raw = file.endsWith(".json") ? JSON.parse(text) : parseYaml(text)
      if (!isObject(raw)) continue
      const resolved = (await new Resolver().resolve(structuredClone(raw))).result as unknown
      const fmts = formatSet(raw)
      const mine = new SchemaValidator()
      const context = { path: [], documentInventory: {}, document: { formats: fmts }, rule: { resolved: true } }
      for (const [target, isResolved] of [
        [resolved, true],
        [raw, false],
      ] as const) {
        const schema = getSchema(fmts, isResolved)
        if (schema === undefined) continue
        const options = { schema, allErrors: true, prepareResults: isResolved ? prepareResults : undefined }
        const expected = spectralSchema(target, options, context) as SchemaResult[]
        const actual = mine.results(target, [], {
          schema,
          allErrors: true,
          missingRefs: "ignore",
          ...(isResolved ? { prepareResults: (e: AjvError[]) => prepareResults(e) } : {}),
        })
        checks++
        if (normalize(expected) !== normalize(actual))
          diffs.push(
            `${file} document (resolved=${isResolved})\n  spectral=${normalize(expected).slice(0, 300)}\n  fast-lint=${normalize(actual).slice(0, 300)}`,
          )
      }
      for (const { path, message } of messages(resolved)) {
        // the example engine's kernel of asyncApi2MessageExamplesValidation (traits merged first, as the linter does)
        const oracle = messageExamples(message, null, { ...context, path }) as SchemaResult[] | undefined
        const host = { validator: mine, resolved: true, invalidOptions: (fn: string) => new TypeError(fn) }
        const kernel = messageExampleResults(mergeTraits(message), path, host)
        kernelChecks++
        if (normalize(oracle) !== normalize(kernel))
          diffs.push(`${file} ${path.join("/")} (kernel)\n  spectral=${normalize(oracle).slice(0, 300)}`)
        for (const [index, example] of (message["examples"] as unknown[]).entries()) {
          for (const field of ["payload", "headers"]) {
            const value = isObject(example) ? example[field] : undefined
            if (value === undefined) continue
            const schema = message[field] ?? {}
            const at = [...path, "examples", index, field]
            const expected = spectralSchema(
              value,
              { schema, allErrors: true },
              { ...context, path: at },
            ) as SchemaResult[]
            const actual = mine.results(value, at, { schema, allErrors: true, missingRefs: "ignore" })
            checks++
            if (normalize(expected) !== normalize(actual))
              diffs.push(
                `${file} ${at.join("/")}\n  spectral=${normalize(expected).slice(0, 300)}\n  fast-lint=${normalize(actual).slice(0, 300)}`,
              )
          }
        }
      }
    }
    console.log(`AsyncAPI differential: ${checks} checks (${kernelChecks} kernel), ${diffs.length} differences`)
    expect(diffs).toEqual([])
  })
})
