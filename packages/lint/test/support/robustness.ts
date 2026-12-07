// Robustness fuzzing (roadmap stage P): documents no linter should crash or hang on (self-referencing schemas,
// nesting deeper than any stack, huge arrays, long strings) and seeded mutations of corpus documents, linted with
// every kind of preset: Spectral's rulesets, Redocly's presets, vacuum's OWASP set and the native presets. Each run
// must resolve, give no `rule-error` and finish in time.
//
//   node --conditions=source test-support/robustness.ts <preset> [--without-graph] <document ...>
//
// `--without-graph` lints each document as a parsed document whose index says it has no `$ref` (the host's word), so
// the bundler (a dependency whose reference crawl recurses once per reference) is left out and the rules meet chains of
// references deeper than it can follow: the struct walk, the followed walk and the collectors must not recurse.
//
// prints one JSON line per document: `{ file, ms, results, ruleErrors, codes }` or `{ file, error }`. Plain Node is
// what the command line runs (vitest's module wrappers can turn V8's stack overflow into another error).

import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { basename, join } from "node:path"
import type { ParsedDocument } from "../../src/core/index.ts"
import { CHAIN_SHAPES, chainDocument } from "./deep-chains.ts"

const ROOT = join(import.meta.dirname, "../..")

/** The presets, as `--ruleset` values or configuration files written into the work directory. */
export const PRESETS: Readonly<
  Record<string, { readonly ruleset?: string; readonly file?: readonly [string, string] }>
> = {
  spectral: { ruleset: join(ROOT, "bench/config/spectral-all.yaml") },
  "redocly-recommended": { file: ["redocly-recommended/redocly.yaml", "extends: [recommended]\n"] },
  "redocly-all": { file: ["redocly-all/redocly.yaml", "extends: [all]\n"] },
  "vacuum-owasp": { file: ["vacuum-owasp.yaml", "extends: [[vacuum:owasp, all]]\n"] },
  "fast-lint-recommended": { ruleset: "aspec:recommended" },
  "fast-lint-all": { ruleset: "aspec:all" },
}

/** The `ruleset` option of a preset (its configuration file written below `work`). */
export const rulesetOf = (preset: string, work: string): string => {
  const entry = PRESETS[preset]
  if (entry === undefined) throw new Error(`unknown preset ${preset}`)
  if (entry.ruleset !== undefined) return entry.ruleset
  const [name, text] = entry.file ?? ["", ""]
  const path = join(work, "config", name)
  mkdirSync(join(path, ".."), { recursive: true })
  writeFileSync(path, text)
  return path
}

type Json = unknown
type Schemas = Record<string, Json>

const nest = (depth: number, wrap: (inner: Json) => Json, leaf: Json): Json => {
  let value = leaf
  for (let i = 0; i < depth; i++) value = wrap(value)
  return value
}

const oas3 = (schemas: Schemas, extra: Record<string, Json> = {}, version = "3.0.3"): Json => ({
  openapi: version,
  info: { title: "t", version: "1" },
  paths: {
    "/a": {
      get: {
        responses: {
          "200": {
            description: "ok",
            content: {
              "application/json": {
                schema: { $ref: `#/components/schemas/${Object.keys(schemas)[0]}` },
                example: { a: 1 },
              },
            },
          },
        },
      },
    },
  },
  components: { schemas },
  ...extra,
})

const ref = (name: string): Json => ({ $ref: `#/components/schemas/${name}` })

/** Schemas that apply themselves, through every applicator. */
const SELF: Readonly<Record<string, Schemas>> = {
  oneOf: { A: { oneOf: [ref("A")], example: { a: 1 } } },
  anyOf: { A: { anyOf: [ref("A")], example: { a: 1 } } },
  allOf: { A: { allOf: [ref("A")], example: 1, default: 2 } },
  not: { A: { not: ref("A"), example: 1 } },
  ref: { A: ref("A") },
  properties: { A: { type: "object", properties: { a: ref("A") }, example: { a: { a: {} } } } },
  items: { A: { type: "array", items: ref("A"), example: [[[]]] } },
  additional: { A: { additionalProperties: ref("A"), example: { a: { b: {} } } } },
  // oxlint-disable-next-line unicorn/no-thenable -- JSON Schema's `then`
  if: { A: { if: ref("A"), then: { type: "string" }, example: 1 } },
  cycle: { A: { oneOf: [ref("B")], example: 1 }, B: { allOf: [ref("A")] } },
  discriminator: { A: { oneOf: [ref("A")], discriminator: { propertyName: "t" }, example: { t: "A" } } },
}

const asDefinitions = (schemas: Schemas): Json =>
  JSON.parse(JSON.stringify(schemas).replaceAll("#/components/schemas/", "#/definitions/")) as Json

const selfDocuments = (): [string, Json][] =>
  Object.entries(SELF).flatMap(([name, schemas]): [string, Json][] => [
    [`self-${name}-oas30`, oas3(schemas)],
    [`self-${name}-oas31`, oas3(schemas, {}, "3.1.0")],
    [
      `self-${name}-oas2`,
      {
        swagger: "2.0",
        info: { title: "t", version: "1" },
        paths: { "/a": { get: { responses: { "200": { description: "ok", schema: { $ref: "#/definitions/A" } } } } } },
        definitions: asDefinitions(schemas),
      },
    ],
    [
      `self-${name}-aas2`,
      {
        asyncapi: "2.6.0",
        info: { title: "t", version: "1" },
        channels: { c: { publish: { message: { payload: ref("A"), examples: [{ payload: { a: 1 } }] } } } },
        components: { schemas },
      },
    ],
    [
      `self-${name}-aas3`,
      {
        asyncapi: "3.0.0",
        info: { title: "t", version: "1" },
        channels: { c: { address: "c", messages: { m: { payload: ref("A"), examples: [{ payload: { a: 1 } }] } } } },
        operations: { o: { action: "send", channel: { $ref: "#/channels/c" } } },
        components: { schemas },
      },
    ],
  ])

/**
 * Nesting as text, since serializing it recurses: `open` repeated, the leaf, `close` repeated. A document holds it as
 * the string `"<<name>>"`, replaced when the document is written.
 */
const deep = (depth: number, open: string, leaf: string, close: string): string =>
  `${open.repeat(depth)}${leaf}${close.repeat(depth)}`

type Deep = Readonly<Record<string, string>>

const deepDocuments = (depth: number): [string, Json, Deep][] => {
  const properties = deep(depth, '{"type":"object","properties":{"a":', '{"type":"string"}', "}}")
  const data = deep(depth, '{"a":', "1", "}")
  return [
    [`deep-properties-${depth}`, oas3({ A: "<<a>>" }), { a: properties }],
    [
      `deep-items-${depth}`,
      oas3({ A: "<<a>>" }),
      { a: deep(depth, '{"type":"array","items":', '{"type":"string"}', "}") },
    ],
    [`deep-allOf-${depth}`, oas3({ A: "<<a>>" }), { a: deep(depth, '{"allOf":[', '{"type":"string"}', "]}") }],
    [
      `deep-oneOf-${depth}`,
      oas3({ A: "<<a>>" }),
      { a: deep(depth, '{"oneOf":[', '{"type":"string"}', ',{"type":"integer"}]}') },
    ],
    [`deep-example-${depth}`, oas3({ A: { type: "object", example: "<<a>>" } }), { a: data }],
    [
      `deep-recursive-example-${depth}`,
      oas3({ A: { type: "object", properties: { a: ref("A") }, example: "<<a>>" } }),
      { a: deep(depth, '{"a":', "{}", "}") },
    ],
    [
      `deep-extension-${depth}`,
      oas3({ A: { type: "string" } }, { "x-deep": "<<a>>" }),
      { a: deep(depth, "[", "1", "]") },
    ],
    [
      `deep-reference-chain-${depth}`,
      oas3(
        Object.fromEntries(
          Array.from({ length: depth }, (_, i) => [
            `A${i}`,
            i === depth - 1 ? { type: "string", example: 1 } : ref(`A${i + 1}`),
          ]),
        ),
      ),
      {},
    ],
    [
      `deep-asyncapi-payload-${depth}`,
      {
        asyncapi: "2.6.0",
        info: { title: "t", version: "1" },
        channels: { c: { publish: { message: { payload: "<<a>>", examples: [{ payload: "<<b>>" }] } } } },
      },
      { a: properties, b: deep(depth, '{"a":', '"s"', "}") },
    ],
  ]
}

const sizeDocuments = (size: number): [string, Json][] => {
  const long = "x".repeat(size * 25)
  return [
    [
      "huge-enum",
      oas3({ A: { type: "string", enum: Array.from({ length: size }, (_, i) => `v${i}`), example: "v1" } }),
    ],
    [
      // one result per value, on a schema referenced from 300 places: given once per origin, not once per place
      "huge-enum-shared",
      oas3(
        { A: { type: "string", enum: Array.from({ length: size }, (_, i) => i) } },
        {
          paths: Object.fromEntries(
            Array.from({ length: 300 }, (_, i) => [
              `/p${i}`,
              {
                get: {
                  responses: { "200": { description: "ok", content: { "application/json": { schema: ref("A") } } } },
                },
              },
            ]),
          ),
        },
      ),
    ],
    [
      "huge-unique-example",
      oas3({ A: { type: "array", uniqueItems: true, example: Array.from({ length: size }, (_, i) => ({ i })) } }),
    ],
    [
      "huge-paths",
      {
        openapi: "3.0.3",
        info: { title: "t", version: "1" },
        paths: Object.fromEntries(
          Array.from({ length: size / 10 }, (_, i) => [
            `/p${i}/{id}`,
            { get: { operationId: "op", parameters: [{ name: "id", in: "path", required: true }], responses: {} } },
          ]),
        ),
      },
    ],
    [
      "huge-tags",
      {
        openapi: "3.0.3",
        info: { title: "t", version: "1" },
        tags: Array.from({ length: size / 4 }, (_, i) => ({ name: `t${i % 100}` })),
        paths: {},
      },
    ],
    [
      "huge-allOf",
      oas3({
        A: {
          allOf: Array.from({ length: size / 40 }, (_, i) => ({ properties: { [`p${i}`]: { type: "string" } } })),
          example: {},
        },
      }),
    ],
    [
      "long-strings",
      oas3(
        { A: { type: "string", description: long, example: long } },
        { info: { title: long, version: "1", description: long } },
      ),
    ],
    ["long-key", oas3({ [`A${"k".repeat(size * 5)}`]: { type: "string" } })],
    [
      "long-pattern",
      oas3({ A: { type: "string", pattern: `^(a|b)*${"c".repeat(size / 2)}$`, example: "a".repeat(size / 2) } }),
    ],
    [
      "long-path",
      oas3({ A: { type: "string" } }, { paths: { [`/${"{p}/".repeat(size / 10)}`]: { get: { responses: {} } } } }),
    ],
    [
      "broken-references",
      oas3({
        A: { $ref: `#/${"%".repeat(100)}` },
        B: { $ref: "#/components/schemas/B/properties/x" },
        C: { $ref: "" },
        D: { $ref: 5 },
      }),
    ],
  ]
}

/** A seeded generator (mulberry32), so mutations are the same in every run. */
const random = (seed: number): (() => number) => {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const record = (value: Json): Record<string, Json> | undefined =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, Json>) : undefined

/** The schema map of a document and the pointer prefix of its members. */
const schemaMap = (doc: Record<string, Json>): [Record<string, Json>, string] | undefined => {
  const definitions = record(doc["definitions"])
  if (definitions !== undefined) return [definitions, "#/definitions/"]
  const schemas = record(record(doc["components"])?.["schemas"])
  return schemas === undefined ? undefined : [schemas, "#/components/schemas/"]
}

const MUTATIONS: Readonly<Record<string, (doc: Record<string, Json>, pick: () => number, size: number) => void>> = {
  "self-oneOf": (doc, pick) => {
    const [schemas, prefix] = schemaMap(doc) ?? [{}, ""]
    const names = Object.keys(schemas)
    const name = names[Math.floor(pick() * names.length)]
    if (name !== undefined) schemas[name] = { ...record(schemas[name]), oneOf: [{ $ref: `${prefix}${name}` }] }
  },
  "self-cycle": (doc, pick) => {
    const [schemas, prefix] = schemaMap(doc) ?? [{}, ""]
    const names = Object.keys(schemas)
    const a = names[Math.floor(pick() * names.length)]
    const b = names[Math.floor(pick() * names.length)]
    if (a === undefined || b === undefined) return
    schemas[a] = { ...record(schemas[a]), allOf: [{ $ref: `${prefix}${b}` }] }
    schemas[b] = { ...record(schemas[b]), anyOf: [{ $ref: `${prefix}${a}` }] }
  },
  "deep-example": (doc, pick, size) => {
    const [schemas] = schemaMap(doc) ?? [{}, ""]
    const name = Object.keys(schemas)[Math.floor(pick() * Object.keys(schemas).length)]
    if (name !== undefined) schemas[name] = { ...record(schemas[name]), example: nest(size / 100, (a) => ({ a }), 1) }
  },
  "huge-enum": (doc, pick, size) => {
    const [schemas] = schemaMap(doc) ?? [{}, ""]
    const name = Object.keys(schemas)[Math.floor(pick() * Object.keys(schemas).length)]
    if (name !== undefined)
      schemas[name] = { ...record(schemas[name]), enum: Array.from({ length: size }, (_, i) => i % 7) }
  },
  "long-description": (doc, _pick, size) => {
    const info = record(doc["info"])
    if (info !== undefined) info["description"] = "d".repeat(size * 25)
  },
}

const plain = (documents: [string, Json][]): [string, Json, Deep][] => documents.map(([name, doc]) => [name, doc, {}])

/** The generated documents, written to `dir`; `size` scales the huge arrays and long strings. */
export const generateDocuments = (
  dir: string,
  { depths, size }: { depths: readonly number[]; size: number },
): string[] => {
  mkdirSync(dir, { recursive: true })
  const documents = [...plain(selfDocuments()), ...depths.flatMap(deepDocuments), ...plain(sizeDocuments(size))]
  return documents.map(([name, doc, parts]) => {
    const file = join(dir, `${name}.json`)
    let text = JSON.stringify(doc)
    for (const [key, part] of Object.entries(parts)) text = text.replace(`"<<${key}>>"`, () => part)
    writeFileSync(file, text)
    return file
  })
}

/** Chains of references of every shape (`deep-chains.ts`) and length, written to `dir`. */
export const chainDocuments = (dir: string, lengths: readonly number[]): string[] => {
  mkdirSync(dir, { recursive: true })
  return lengths.flatMap((length) =>
    CHAIN_SHAPES.map((shape) => {
      const file = join(dir, `chain-${shape}-${length}.json`)
      writeFileSync(file, JSON.stringify(chainDocument(shape, length)))
      return file
    }),
  )
}

/** Every mutation of each corpus JSON document (YAML ones are left alone), written to `dir`. */
export const mutateCorpus = (
  dir: string,
  files: readonly string[],
  { seed, size }: { seed: number; size: number },
): string[] => {
  mkdirSync(dir, { recursive: true })
  const pick = random(seed)
  return files.flatMap((source) =>
    Object.entries(MUTATIONS).map(([name, mutate]) => {
      const doc = JSON.parse(readFileSync(source, "utf8")) as Record<string, Json>
      mutate(doc, pick, size)
      const file = join(dir, `${basename(source, ".json")}--${name}.json`)
      writeFileSync(file, JSON.stringify(doc))
      return file
    }),
  )
}

/** One line of the runner's output. */
export interface Outcome {
  readonly file: string
  readonly ms?: number
  readonly results?: number
  readonly ruleErrors?: readonly string[]
  readonly codes?: readonly string[]
  readonly error?: string
}

/** A document as the host parses it, with an index saying it has no `$ref` (the bundler is left out). */
const withoutGraph = async (file: string): Promise<{ readonly document: ParsedDocument }> => {
  const { parseDocument } = await import("../../src/parse/index.ts")
  const parsed = parseDocument(readFileSync(file, "utf8"), file)
  return {
    document: Object.assign(Object.create(Object.getPrototypeOf(parsed) as object | null) as ParsedDocument, parsed, {
      index: { hasRefs: false },
    }),
  }
}

const run = async (preset: string, args: readonly string[]): Promise<void> => {
  const { createLinter } = await import("../../src/linter/index.ts")
  const graphless = args[0] === "--without-graph"
  const files = graphless ? args.slice(1) : args
  const work = join(files[0] ?? ROOT, "..", "..")
  const linter = createLinter({ ruleset: rulesetOf(preset, work), discover: false })
  for (const file of files) {
    const start = performance.now()
    let outcome: Outcome
    try {
      const results = graphless ? await linter.lint(await withoutGraph(file)) : await linter.lint(file)
      outcome = {
        file,
        ms: Math.round(performance.now() - start),
        results: results.length,
        ruleErrors: results
          .filter((result) => result.code === "rule-error")
          .map((result) => result.message.slice(0, 300)),
        codes: [...new Set(results.map((result) => result.code))].filter((code) => code === "document-too-deep"),
      }
    } catch (error) {
      outcome = { file, error: String(error instanceof Error ? (error.stack ?? error.message) : error).slice(0, 2000) }
    }
    process.stdout.write(`${JSON.stringify(outcome)}\n`)
  }
}

if (process.argv[1] === import.meta.filename) {
  const [preset, ...files] = process.argv.slice(2)
  await run(preset ?? "", files)
}
