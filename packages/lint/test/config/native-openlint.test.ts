/* oxlint-disable unicorn/no-thenable -- declarative rules name their checks `then` */
// The OpenLint conformance cases that `aspec-lint.yaml` can express, converted to declarative rules and compared with
// the results Spectral 6.17.1 recorded for their Spectral rulesets (code, message, path, severity, source, range).
//
// The converter maps a case's `given` to a kind (and a subject or `when`) through GIVENS, its core functions to
// assertions and its rule members to the native ones. Cases it cannot express are skipped: rulesets with aliases,
// extends, overrides, custom functions, parser options or ruleset-level formats, givens outside GIVENS, functions
// without an assertion. A subject taken from the given exists whenever Spectral calls the function (the given matched
// it), so it becomes a `when` that it is defined; a `then.field` of a value function is `optional`, as Spectral's
// input checks skip absent values.

import { readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { parseYaml } from "../../src/parse/index.ts"
import { isPlainObject } from "../../src/core/index.ts"
import { FORMATS } from "../../src/rules/assert/index.ts"
import { detectFormats, familyOf } from "../../src/model/index.ts"
import { afterAll, describe, expect, it } from "vite-plus/test"
import { loadRuleset } from "../../src/config/index.ts"
import {
  comparable,
  difference,
  FIXTURES,
  lintText,
  loadSuite,
  materialize,
  removeDirectory,
  type Fixture,
} from "./support/fixtures.ts"

type Json = Record<string, unknown>

interface Target {
  readonly on: string
  readonly when?: Json
  /** The subject the given selects below the node. */
  readonly subject?: { readonly property?: string; readonly field?: string }
}

const METHODS = "$.paths[*]['get','put','post','delete','options','head','patch','trace']"

/** Givens and the native place they select in an OpenAPI document (`$.paths[*][*]` also matches path item members
 * that are not operations; the converted documents have none). */
const GIVENS: Readonly<Record<string, Target>> = {
  $: { on: "Api" },
  "$.info": { on: "Api", subject: { field: "info" } },
  "$.info.title": { on: "Api", subject: { property: "name" } },
  "$.info.version": { on: "Api", subject: { property: "version" } },
  "$.info.description": { on: "Api", subject: { property: "description" } },
  "$.paths": { on: "Api", subject: { field: "paths" } },
  "$.paths[*][*]": { on: "oas:Operation" },
  [METHODS]: { on: "oas:Operation" },
  "$.paths[*].get": { on: "oas:Operation", when: { method: "get" } },
  "$.paths[*][*].operationId": { on: "oas:Operation", subject: { field: "operationId" } },
  "$.paths[*][?(@.operationId == 'getUser')]": { on: "oas:Operation", when: { name: "getUser" } },
}

const PRESENCE: Readonly<Record<string, Json>> = {
  truthy: { truthy: true },
  falsy: { falsy: true },
  defined: { defined: true },
  undefined: { undefined: true },
}

/** A core function call as assertions; undefined when there is none. */
const assertionsOf = (fn: unknown, options: unknown): Json | undefined => {
  const o = isPlainObject(options) ? options : {}
  if (typeof fn === "string" && PRESENCE[fn] !== undefined) return PRESENCE[fn]
  switch (fn) {
    case "pattern":
      return {
        ...(o["match"] === undefined ? {} : { pattern: o["match"] }),
        ...(o["notMatch"] === undefined ? {} : { notPattern: o["notMatch"] }),
      }
    case "enumeration":
      return { enum: o["values"] }
    case "length":
      return { length: o }
    case "casing":
      return { casing: o }
    case "schema":
      return { schema: o["schema"] }
    case "xor":
    case "or":
      return { [fn]: o["properties"] }
    default:
      return undefined
  }
}

const subjectOf = (target: Target, field: string | undefined): Json => {
  const base = target.subject?.field ?? target.subject?.property
  if (field === "@key") return { ...target.subject, keys: true }
  if (field === undefined) return { ...target.subject }
  if (target.subject?.property !== undefined) return { property: target.subject.property }
  return { field: base === undefined ? field : `${base}.${field}` }
}

const thenOf = (target: Target, clause: unknown): Json | undefined => {
  if (!isPlainObject(clause)) return undefined
  const assertions = assertionsOf(clause["function"], clause["functionOptions"])
  if (assertions === undefined) return undefined
  const presence = Object.keys(assertions).some((key) => PRESENCE[key] !== undefined)
  const optional = clause["field"] !== undefined && clause["field"] !== "@key" && !presence
  const field = typeof clause["field"] === "string" ? clause["field"] : undefined
  return { ...subjectOf(target, field), ...assertions, ...(optional ? { optional: true } : {}) }
}

const UNSUPPORTED = ["aliases", "extends", "overrides", "functions", "functionsDir", "parserOptions", "formats"]
const DROPPED = new Set(["given", "then", "recommended", "tags", "type", "extensions"])

const ruleOf = (rule: unknown): Json | undefined => {
  if (!isPlainObject(rule) || typeof rule["given"] !== "string") return undefined
  const target = GIVENS[rule["given"]]
  if (target === undefined) return undefined
  const clauses = Array.isArray(rule["then"]) ? rule["then"] : [rule["then"]]
  const then = clauses.map((clause) => thenOf(target, clause))
  if (then.length === 0 || then.some((item) => item === undefined)) return undefined
  const formats = rule["formats"]
  if (Array.isArray(formats) && !formats.every((name) => typeof name === "string" && FORMATS[name] !== undefined))
    return undefined
  const when = [
    ...(target.when === undefined ? [] : [target.when]),
    ...(target.subject === undefined ? [] : [{ ...target.subject, defined: true }]),
  ]
  const members = Object.fromEntries(Object.entries(rule).filter(([key]) => !DROPPED.has(key)))
  return { ...members, on: target.on, ...(when.length === 0 ? {} : { when }), then }
}

/** True when the case lints an OpenAPI or AsyncAPI document (declarative rules see the model of those). */
const isApiDocument = (fixture: Fixture): boolean => {
  const text = fixture.documents[fixture.entry]
  if (typeof text !== "string") return false
  const family = familyOf(detectFormats(parseYaml(text, fixture.entry).data))
  return family === "openapi" || family === "asyncapi"
}

/** The `aspec-lint.yaml` (as JSON) of a case, or undefined when the case cannot be expressed. */
const convert = (fixture: Fixture): Json | undefined => {
  if (fixture.spectral.results === undefined || !isApiDocument(fixture)) return undefined
  const text = fixture.documents[String(fixture.ruleset["file"])]
  if (typeof text !== "string") return undefined
  const definition = parseYaml(text, "ruleset.yaml").data
  if (!isPlainObject(definition) || !isPlainObject(definition["rules"])) return undefined
  if (UNSUPPORTED.some((key) => key in definition)) return undefined
  const rules = Object.entries(definition["rules"]).map(([name, rule]) => [name, ruleOf(rule)] as const)
  if (rules.length === 0 || rules.some(([, rule]) => rule === undefined)) return undefined
  const extensions = Object.fromEntries(Object.entries(definition).filter(([key]) => key.startsWith("x-")))
  return { ...extensions, rules: Object.fromEntries(rules) }
}

/** Cases whose native results differ from Spectral's, with the cause. */
const KNOWN: Readonly<Record<string, string>> = {
  "openlint-conformance/functions/casing":
    "`field: @key` + pattern: Spectral prints the value at the key's path (`Object{}`), the native message prints the key",
}

const outcomes: { id: string; difference: string | undefined }[] = []

const run = async (fixture: Fixture, config: Json): Promise<string | undefined> => {
  const base = materialize(fixture.documents)
  try {
    const file = join(base, "fast-lint.json")
    writeFileSync(file, JSON.stringify(config))
    const loaded = await loadRuleset(file)
    const source = join(base, fixture.entry)
    const results = await lintText(loaded, readFileSync(source, "utf8"), source, { root: base })
    return difference(comparable(results, base), fixture.spectral.results ?? [])
  } finally {
    removeDirectory(base)
  }
}

const SUITE = join(FIXTURES, "openlint")
const cases = loadSuite(SUITE).flatMap((fixture) => {
  const config = convert(fixture)
  return config === undefined ? [] : [{ fixture, config }]
})

describe("OpenLint conformance as aspec-lint.yaml", () => {
  for (const { fixture, config } of cases) {
    it(fixture.id, async () => {
      const diff = await run(fixture, config)
      outcomes.push({ id: fixture.id, difference: diff })
      if (diff !== undefined && process.env["SHOW"] !== undefined) console.log(`DIFF ${fixture.id}: ${diff}`)
      if (KNOWN[fixture.id] === undefined) expect(diff).toBeUndefined()
      else expect(diff).toBeDefined()
    })
  }

  afterAll(() => {
    const same = outcomes.filter((outcome) => outcome.difference === undefined).length
    console.log(`OpenLint as aspec-lint.yaml: ${cases.length} of 254 cases converted, ${same} identical to Spectral`)
  })
})
