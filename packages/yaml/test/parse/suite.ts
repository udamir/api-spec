// The YAML test suite (data-2022-01-17) against `parse(text, { all: true })`: a valid case with `in.json` passes when
// the data of every document equals the JSON values of `in.json` (a stream of JSON texts), an invalid case (`error`
// file) when `parse` throws a `YamlSyntaxError`. Valid cases without `in.json` (complex keys, anchors on keys) must
// parse unless their data cannot be plain JS values (listed in `NOT_DATA`).
//   node --conditions=source test/parse/suite.ts [id...]   prints the score and each failure

import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { isDeepStrictEqual } from "node:util"
import { parse } from "../../src/parse/index.ts"
import { YamlSyntaxError } from "../../src/scanner/error.ts"
import { YAML_TEST_SUITE } from "../corpora.ts"
import { eventCases, type EventCase } from "../scanner/suite.ts"

/** The JSON texts of a stream (`in.json` holds one per document, separated by white space). */
export const jsonStream = (text: string): unknown[] => {
  const values: unknown[] = []
  let depth = 0
  let start = -1
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const char = text[i] as string
    if (quoted) {
      if (char === "\\") i++
      else if (char === '"') quoted = false
      if (!quoted && depth === 0) {
        values.push(JSON.parse(text.slice(start, i + 1)))
        start = -1
      }
      continue
    }
    if (/\s/.test(char)) {
      if (depth === 0 && start !== -1) {
        values.push(JSON.parse(text.slice(start, i)))
        start = -1
      }
      continue
    }
    if (start === -1) start = i
    if (char === '"') quoted = true
    else if (char === "{" || char === "[") depth++
    else if (char === "}" || char === "]") {
      if (--depth === 0) {
        values.push(JSON.parse(text.slice(start, i + 1)))
        start = -1
      }
    }
  }
  if (start !== -1) values.push(JSON.parse(text.slice(start)))
  return values
}

export interface DataCase extends EventCase {
  readonly json?: readonly unknown[]
  /** The case's `out.yaml` and `emit.yaml` (other texts of the same data), when it has them. */
  readonly out?: string
  readonly emit?: string
}

const read = (id: string, name: string): string | undefined => {
  const path = join(YAML_TEST_SUITE, id, name)
  return existsSync(path) ? readFileSync(path, "utf8") : undefined
}

export const dataCases = (): DataCase[] =>
  eventCases().map((test) => {
    const json = read(test.id, "in.json")
    const out = read(test.id, "out.yaml")
    const emit = read(test.id, "emit.yaml")
    return {
      ...test,
      ...(json === undefined ? {} : { json: jsonStream(json) }),
      ...(out === undefined ? {} : { out }),
      ...(emit === undefined ? {} : { emit }),
    }
  })

/**
 * The core schema (YAML 1.2, 10.3.2) written from its table, apart from the package's own: the value of a plain
 * scalar, or of a scalar with a core tag.
 */
const coreValue = (text: string): unknown => {
  if (/^(?:null|Null|NULL|~|)$/.test(text)) return null
  if (/^(?:true|True|TRUE)$/.test(text)) return true
  if (/^(?:false|False|FALSE)$/.test(text)) return false
  if (/^[-+]?[0-9]+$/.test(text)) return Number(text) + 0
  if (/^0o[0-7]+$/.test(text)) return Number.parseInt(text.slice(2), 8)
  if (/^0x[0-9a-fA-F]+$/.test(text)) return Number.parseInt(text.slice(2), 16)
  if (/^[-+]?(?:\.[0-9]+|[0-9]+(?:\.[0-9]*)?)(?:[eE][-+]?[0-9]+)?$/.test(text)) return Number(text)
  if (/^[-+]?\.(?:inf|Inf|INF)$/.test(text)) return text.startsWith("-") ? -Infinity : Infinity
  if (/^\.(?:nan|NaN|NAN)$/.test(text)) return Number.NaN
  return text
}

const CORE_TAGS = new Set(["null", "bool", "int", "float"].map((name) => `tag:yaml.org,2002:${name}`))

/** A scalar's value from its event's tag (or none), style mark and text. */
const scalarOf = (tag: string | undefined, style: string, text: string): unknown => {
  if (tag === undefined) return style === ":" ? coreValue(text) : text
  return CORE_TAGS.has(tag) ? coreValue(text) : text
}

const unescape = (text: string): string =>
  text.replaceAll(/\\([\\ntrb])/g, (_, char: string) => ({ n: "\n", t: "\t", r: "\r", b: "\b" })[char] ?? char)

const EVENT = /^([+=-][A-Z]{3})(?: (?:---|\.\.\.|\{\}|\[\]))?(?: &(\S+))?(?: <([^>]*)>)?(?: (.*))?$/s

/**
 * The data of a case read from its events (`test.event`) alone: mappings as `Map`s (a later equal key replaces an
 * earlier one), scalars typed by the core schema, a tag outside it keeping the content: what `parse` gives with
 * `maps: true` and `duplicateKeys: "last"`, found without its parser.
 */
export const eventData = (events: string): unknown[] => {
  const documents: unknown[] = []
  const anchors = new Map<string, unknown>()
  const stack: { node: unknown[] | Map<unknown, unknown>; key: unknown; keyed: boolean }[] = []
  let root: unknown = null
  const add = (value: unknown): void => {
    const top = stack.at(-1)
    if (top === undefined) root = value
    else if (Array.isArray(top.node)) top.node.push(value)
    else if (!top.keyed) {
      top.key = value
      top.keyed = true
    } else {
      top.node.set(top.key, value)
      top.keyed = false
    }
  }
  for (const line of events.split("\n")) {
    const [, kind, anchor, tag, rest] = EVENT.exec(line) ?? []
    if (kind === "+DOC") anchors.clear()
    else if (kind === "-DOC") documents.push(root)
    else if (kind === "=ALI") add(anchors.get((rest ?? "").slice(1)))
    else if (kind === "+MAP" || kind === "+SEQ") {
      const node = kind === "+MAP" ? new Map<unknown, unknown>() : []
      if (anchor !== undefined) anchors.set(anchor, node)
      add(node)
      stack.push({ node, key: undefined, keyed: false })
    } else if (kind === "-MAP" || kind === "-SEQ") stack.pop()
    else if (kind === "=VAL") {
      const value = scalarOf(
        tag === "!" ? "tag:yaml.org,2002:str" : tag,
        (rest ?? "").charAt(0),
        unescape((rest ?? "").slice(1)),
      )
      if (anchor !== undefined) anchors.set(anchor, value)
      add(value)
    }
  }
  return documents
}

/** JSON's view of the data (what `in.json` can hold: no NaN, no Infinity, no cycles). */
const asJson = (value: unknown): unknown => JSON.parse(JSON.stringify(value) ?? "null")

export interface DataResult {
  readonly passed: boolean
  readonly detail: string
}

export const runDataCase = (test: DataCase): DataResult => {
  let data: unknown[]
  try {
    data = parse(test.text, { all: true })
  } catch (error) {
    if (!(error instanceof YamlSyntaxError)) return { passed: false, detail: `crash: ${String(error)}` }
    return { passed: test.invalid, detail: `${error.code}: ${error.message}` }
  }
  if (test.invalid) return { passed: false, detail: "no error" }
  if (test.json === undefined) return { passed: true, detail: "" }
  let actual: unknown
  try {
    actual = data.map(asJson)
  } catch (error) {
    return { passed: false, detail: String(error) }
  }
  if (isDeepStrictEqual(actual, test.json)) return { passed: true, detail: "" }
  return { passed: false, detail: `expected ${JSON.stringify(test.json)}, got ${JSON.stringify(actual)}` }
}

if (import.meta.main) {
  const only = process.argv.slice(2)
  const cases = dataCases().filter((test) => only.length === 0 || only.some((id) => test.id.startsWith(id)))
  let valid = 0
  let validPassed = 0
  let withJson = 0
  let jsonPassed = 0
  let invalidPassed = 0
  for (const test of cases) {
    const result = runDataCase(test)
    if (test.invalid) invalidPassed += result.passed ? 1 : 0
    else {
      valid++
      validPassed += result.passed ? 1 : 0
      if (test.json !== undefined) {
        withJson++
        jsonPassed += result.passed ? 1 : 0
      }
    }
    if (!result.passed || only.length > 0) {
      console.log(
        `${result.passed ? "ok  " : "FAIL"} ${test.id} ${test.invalid ? "(invalid) " : ""}${test.name}: ${result.detail}`,
      )
    }
  }
  console.log(
    `valid ${validPassed}/${valid} (with in.json ${jsonPassed}/${withJson}), invalid ${invalidPassed}/${cases.length - valid}`,
  )
}
