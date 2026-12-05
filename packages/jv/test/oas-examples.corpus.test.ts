// Differential test on real OpenAPI documents: for every example check Spectral's `oasExample` function makes on
// the resolved document, the document-bound validator over the raw document must return the same results
// (messages and paths). Skips when the corpus is missing; FAST_LINT_FULL=1 runs every document.

import { existsSync, readdirSync, readFileSync } from "node:fs"
import { createRequire } from "node:module"
import { join } from "node:path"
import { describe, expect, it } from "vite-plus/test"
import { escapePointerToken, getProp, isObject, type Segment } from "../src/base.ts"
import { oasExampleResults } from "../src/examples.ts"
import { DocumentValidator, SchemaValidator, type SchemaResult, type Scope } from "../src/index.ts"

const require = createRequire(import.meta.url)
const CORPUS =
  process.env["FAST_LINT_CORPUS"] ?? "/Users/damiryusipov/devProjects/jsProjects/github/speclint-poc/corpus/cache"
const FULL = process.env["FAST_LINT_FULL"] === "1"
const SAMPLE = [
  "oas-amadeus_com_amadeus_flight_most_traveled_destinations.json",
  "oas-slack_com.yaml",
  "oas-docker_com_engine.json",
  "oas-zoom_us.yaml",
  "oas-amazonaws_com_ec2.json",
  "oas-xero_com_xero_accounting.json",
  "oas-shutterstock_com.yaml",
  "oas-klarna_com_payments.yaml",
]

const { Resolver } = require("@stoplight/json-ref-resolver")
const { parse: parseYaml } = require("@stoplight/yaml")
const formats = require("@stoplight/spectral-formats")
const oasExample = require("@stoplight/spectral-rulesets/dist/oas/functions/oasExample").default

type Json = Record<string, unknown>
type Version = 2 | 3

const documents = (): string[] => {
  if (!existsSync(CORPUS)) return []
  const all = readdirSync(CORPUS).filter((f) => f.startsWith("oas-"))
  return FULL ? all : SAMPLE.filter((f) => all.includes(f))
}

const parse = (file: string): unknown => {
  const text = readFileSync(join(CORPUS, file), "utf8")
  return file.endsWith(".json") ? JSON.parse(text) : parseYaml(text)
}

/** The raw pointer of a resolved-tree path: local `$ref`s are followed before every step. */
const locate = (raw: unknown, path: readonly Segment[]): string | undefined => {
  let node = raw
  let pointer = ""
  for (const segment of [...path, null]) {
    for (let guard = 0; isObject(node) && typeof node["$ref"] === "string" && guard < 64; guard++) {
      const ref = node["$ref"]
      if (!ref.startsWith("#")) return undefined
      pointer = ref.slice(1)
      node = pointer
        .split("/")
        .slice(1)
        .reduce<unknown>((v, t) => getProp(v, decodeURIComponent(t).replace(/~1/g, "/").replace(/~0/g, "~")), raw)
    }
    if (segment === null) break
    if (!isObject(node) && !Array.isArray(node)) return undefined
    node = getProp(node, segment)
    pointer += `/${escapePointerToken(String(segment))}`
  }
  return pointer
}

const matches = (path: readonly Segment[], prefixes: readonly (readonly string[])[]): boolean =>
  prefixes.some((p) => p.every((s, i) => s === "*" || s === path[i]))

const scopeOf = (path: readonly Segment[], version: Version): Scope => {
  const request =
    version === 3 &&
    matches(path, [
      ["components", "requestBodies"],
      ["paths", "*", "*", "requestBody"],
    ])
  const responses =
    version === 3
      ? [
          ["components", "responses"],
          ["paths", "*", "*", "responses"],
        ]
      : [["responses"], ["paths", "*", "*", "responses"]]
  return request ? "request" : matches(path, responses) ? "response" : "none"
}

interface Item {
  readonly value: unknown
  readonly path: Segment[]
}

/** oasExample's validation items (getMediaValidationItems / getSchemaValidationItems). */
const items = (target: Json, path: readonly Segment[], type: "media" | "schema", version: Version): Item[] => {
  if (type === "schema")
    return (version === 2 ? ["example", "x-example", "default"] : ["example", "default"])
      .filter((f) => f in target)
      .map((f) => ({ value: target[f], path: [...path, f] }))
  const fields =
    version === 2
      ? [["examples", true, false]]
      : [
          ["example", false, false],
          ["examples", true, true],
        ]
  for (const [field, multiple, keyed] of fields as [string, boolean, boolean][]) {
    if (!(field in target)) continue
    const value = target[field]
    if (!multiple) return [{ value, path: [...path, field] }]
    if (!isObject(value)) return []
    return Object.keys(value).flatMap((key) => {
      const example = value[key]
      if (version === 3 && keyed && (!isObject(example) || "externalValue" in example)) return []
      return [
        {
          value: keyed && isObject(example) ? example["value"] : example,
          path: [...path, field, key, ...(keyed ? ["value"] : [])],
        },
      ]
    })
  }
  return []
}

interface Site {
  readonly target: Json
  readonly path: Segment[]
  readonly type: "media" | "schema"
}

const SCHEMA_HINTS = ["enum", "type", "format", "properties", "items"]

/** Media/parameter objects with examples and schemas with example/default, each object once per scope. */
const sites = (resolved: unknown, version: Version): Site[] => {
  const out: Site[] = []
  const seen = new Set<string>()
  const ids = new WeakMap<object, number>()
  let next = 0
  const visit = (value: unknown, path: Segment[], depth: number): void => {
    if (depth > 40 || (!isObject(value) && !Array.isArray(value))) return
    if (isObject(value)) {
      if (!ids.has(value)) ids.set(value, next++)
      const media = isObject(value["schema"]) && (value["example"] !== undefined || value["examples"] !== undefined)
      const schema =
        path.at(-1) !== "properties" &&
        (value["example"] !== undefined || value["default"] !== undefined) &&
        SCHEMA_HINTS.some((k) => k in value)
      for (const [type, applies] of [
        ["media", media],
        ["schema", schema],
      ] as const) {
        const key = `${type}:${ids.get(value)}:${scopeOf(path, version)}`
        if (applies && !seen.has(key)) {
          seen.add(key)
          out.push({ target: value, path, type })
        }
      }
    }
    for (const [k, v] of Object.entries(value)) visit(v, [...path, Array.isArray(value) ? Number(k) : k], depth + 1)
  }
  visit(resolved, [], 0)
  return out
}

const formatSet = (doc: Json): Set<unknown> => {
  if (doc["swagger"] === "2.0") return new Set([formats.oas2])
  const version = String(doc["openapi"])
  return new Set([formats.oas3, version.startsWith("3.1") ? formats.oas3_1 : formats.oas3_0])
}

const normalize = (results: readonly SchemaResult[] | undefined): string =>
  JSON.stringify((results ?? []).map((r) => ({ message: r.message, path: r.path.map(String) })))

describe.skipIf(documents().length === 0)("OpenAPI example checks on the corpus", () => {
  it("returns Spectral's oasExample results for every example check", async () => {
    let calls = 0
    let values = 0
    let invalid = 0
    let spectralMs = 0
    let fastLintMs = 0
    const diffs: string[] = []
    for (const file of documents()) {
      const raw = parse(file)
      if (!isObject(raw)) continue
      const resolved = (await new Resolver().resolve(structuredClone(raw))).result as unknown
      const fmts = formatSet(raw)
      const version: Version = fmts.has(formats.oas2) ? 2 : 3
      const v31 = fmts.has(formats.oas3_1)
      let started = performance.now()
      const validator = new DocumentValidator(raw, {
        dialect: v31 ? "draft2020-12" : "draft4",
        oas2: version === 2,
        nullableMessage: !v31,
      })
      fastLintMs += performance.now() - started
      const inventory = new SchemaValidator()
      const context = { document: { formats: fmts, data: resolved }, documentInventory: {}, rule: { resolved: true } }
      for (const site of sites(resolved, version)) {
        const schemaPath = site.type === "media" ? [...site.path, "schema"] : site.path
        const pointer = locate(raw, schemaPath)
        if (pointer === undefined) continue
        const options = { oasVersion: version, schemaField: site.type === "media" ? "schema" : "$", type: site.type }
        started = performance.now()
        const expected = oasExample(site.target, options, { ...context, path: site.path }) as SchemaResult[] | undefined
        spectralMs += performance.now() - started
        started = performance.now()
        const node = validator.nodeAt(pointer)
        const scope = site.type === "media" ? scopeOf(site.path, version) : "none"
        const list = items(site.target, site.path, site.type, version)
        const actual =
          node === undefined ? [] : list.flatMap((item) => validator.results(node, item.value, item.path, { scope }))
        fastLintMs += performance.now() - started
        // the example engine's oasExample kernel, as the linter calls it
        const kernel = oasExampleResults({
          target: site.target,
          options,
          path: site.path,
          plan: { dialect: v31 ? "draft2020-12" : "draft4", nullable: !v31, oas2: version === 2 },
          raw,
          resolved,
          oas2: version === 2,
          resolvedRule: true,
          host: { validator: inventory, resolved: true, invalidOptions: (fn) => new TypeError(fn) },
        })
        if (normalize(expected) !== normalize(kernel))
          diffs.push(`${file} ${site.path.join("/")} (kernel)\n  spectral=${normalize(expected).slice(0, 400)}`)
        calls++
        values += list.length
        if (actual.length > 0) invalid++
        if (normalize(expected) !== normalize(actual))
          diffs.push(
            `${file} ${site.path.join("/")}\n  spectral=${normalize(expected).slice(0, 400)}\n  fast-lint=${normalize(actual).slice(0, 400)}`,
          )
      }
    }
    console.log(
      `oasExample differential: ${calls} checks (${values} values, ${invalid} with results), ${diffs.length} differences; ` +
        `Spectral ${spectralMs.toFixed(0)} ms, fast-lint ${fastLintMs.toFixed(0)} ms`,
    )
    expect(diffs.slice(0, 20)).toEqual([])
  })
})
