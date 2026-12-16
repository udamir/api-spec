// aspec's CLI's strict parse (`packages/cli/src/yaml/parse.ts`, on yaml 2.9.1) as the oracle of `parseDocument`'s
// JSON model, and the mapping from a `YamlDocument` to the CLI's result that the CLI's switch (stage S7) will use:
// conflict markers are one IN-004 finding, a second document IN-001 `multiple-documents`, syntax errors IN-001
// `syntax` (no value, no ranges), a repeated key IN-002 with the earlier definitions, the JSON model's warnings
// IN-003; ranges by JSON Pointer from `locate` over the data's paths.

import { fileURLToPath } from "node:url"
import { parseDocument, type YamlDocument } from "../../src/document/index.ts"
import type { Span } from "../../src/scanner/input/syntax-error.ts"

export interface Range {
  readonly startLine: number
  readonly startColumn: number
  readonly endLine: number
  readonly endColumn: number
}

/** A finding as the comparison sees it. */
export interface Found {
  readonly rule: string
  readonly template: string
  readonly range: Range | undefined
  readonly related: readonly (Range | undefined)[]
}

/** The CLI's result reduced to what is compared. */
export interface Parsed {
  readonly value: unknown
  readonly findings: readonly Found[]
  readonly ranges: ReadonlyMap<string, Range>
}

interface CliFinding {
  readonly rule: string
  readonly message: { readonly template: string }
  readonly location: { readonly range?: Range }
  readonly related?: readonly { readonly range?: Range }[]
}

interface CliParsed {
  readonly value: unknown
  readonly findings: readonly CliFinding[]
  readonly ranges: ReadonlyMap<string, Range>
}

/** The CLI's YAML layer on yaml 2.9.1, frozen by the CLI as the oracle of its switch to `@api-spec/yaml`. */
export const CLI_ORACLE = fileURLToPath(new URL("../../../cli/test/support/yamlOracle.ts", import.meta.url))

/** The CLI's `parseYaml` on yaml 2.9.1, loaded from its source (not type-checked here: it is another package's code). */
export const loadCli = async (): Promise<(text: string) => Parsed> => {
  const cli = (await import(CLI_ORACLE)) as { readonly oracleParseYaml: (text: string) => CliParsed }
  return (text) => {
    const parsed = cli.oracleParseYaml(text)
    return {
      value: parsed.value,
      findings: parsed.findings.map((finding) => ({
        rule: finding.rule,
        template: finding.message.template,
        range: finding.location.range,
        related: (finding.related ?? []).map((related) => related.range),
      })),
      ranges: parsed.ranges,
    }
  }
}

const range = (span: Span): Range => ({
  startLine: span.line,
  startColumn: span.column,
  endLine: span.endLine,
  endColumn: span.endColumn,
})

const TEMPLATES: Readonly<Record<string, string>> = { "inexact-integer": "unsafe-integer" }

const finding = (rule: string, template: string, span: Span | undefined, related: readonly Span[] = []): Found => ({
  rule,
  template,
  range: span === undefined ? undefined : range(span),
  related: related.map(range),
})

const pointer = (base: string, key: string | number): string =>
  `${base}/${String(key).replaceAll("~", "~0").replaceAll("/", "~1")}`

/** Every kept node's range by pointer, from the data's paths. */
const ranges = (document: YamlDocument): Map<string, Range> => {
  const out = new Map<string, Range>()
  const root = document.locate([])
  if (root === undefined) return out
  out.set("", range(root))
  const stack: [unknown, (string | number)[], string][] = [[document.data, [], ""]]
  for (let entry = stack.pop(); entry !== undefined; entry = stack.pop()) {
    const [value, path, at] = entry
    if (typeof value !== "object" || value === null) continue
    for (const key of Array.isArray(value) ? value.keys() : Object.keys(value)) {
      const child = [...path, key]
      const span = document.locate(child)
      if (span !== undefined) out.set(pointer(at, key), range(span))
      stack.push([Reflect.get(value, key), child, pointer(at, key)])
    }
  }
  return out
}

const NONE: ReadonlyMap<string, Range> = new Map()

/** The CLI's result from `parseDocument(text, { jsonModel: true, duplicateKeys: "first" })`. */
export const viaDocument = (text: string): Parsed => {
  const document = parseDocument(text, { jsonModel: true, duplicateKeys: "first" })
  const errors = document.errors
  const markers = errors.filter((error) => error.code === "conflict-marker")
  if (markers.length > 0) {
    const [first, ...rest] = markers.map((marker) => marker.span)
    return { value: null, findings: [finding("IN-004", "conflict-markers", first, rest)], ranges: NONE }
  }
  const extra = errors.find((error) => error.code === "extra-document")
  if (extra !== undefined) {
    return { value: null, findings: [finding("IN-001", "multiple-documents", extra.span)], ranges: NONE }
  }
  if (errors.length > 0) {
    return { value: null, findings: errors.map((error) => finding("IN-001", "syntax", error.span)), ranges: NONE }
  }
  const findings = document.warnings.map((warning) =>
    warning.code === "duplicate-key"
      ? finding("IN-002", "duplicate-key", warning.span, warning.related)
      : finding("IN-003", TEMPLATES[warning.code] ?? warning.code, warning.span),
  )
  return { value: document.data, findings, ranges: ranges(document) }
}

const json = (value: unknown): string =>
  JSON.stringify(value, (_key, item: unknown) => (Object.is(item, -0) ? "-0" : item))

/** Where two results differ (`undefined`: identical): `value`, `findings`, `ranges`, with the first difference. */
export const difference = (ours: Parsed, theirs: Parsed): string | undefined => {
  const a = json(ours.findings)
  const b = json(theirs.findings)
  if (a !== b) return `findings: ${a} vs ${b}`
  const value = [json(ours.value), json(theirs.value)]
  if (value[0] !== value[1]) return `value: ${value[0]?.slice(0, 200)} vs ${value[1]?.slice(0, 200)}`
  for (const [at, theirRange] of theirs.ranges) {
    const our = ours.ranges.get(at)
    if (json(our) !== json(theirRange)) return `range ${at}: ${json(our)} vs ${json(theirRange)}`
  }
  if (ours.ranges.size !== theirs.ranges.size) return `ranges: ${ours.ranges.size} vs ${theirs.ranges.size}`
  return undefined
}

/** A comment as aspec's CLI lists it (`yamlComments`): the pointer of its node and its text. */
export interface Noted {
  readonly pointer: string
  readonly text: string
}

/** The CLI's `yamlComments` on yaml 2.9.1, loaded from its source. */
export const loadCliComments = async (): Promise<(text: string) => Noted[]> => {
  const cli = (await import(CLI_ORACLE)) as { readonly oracleYamlComments: (text: string) => Noted[] }
  return (text) => cli.oracleYamlComments(text).map((note) => ({ pointer: note.pointer, text: note.text }))
}

/** The CLI's comment list from `parseDocument(text, { comments: true })`, blank comments left out as the CLI does. */
export const commentsViaDocument = (text: string): Noted[] =>
  parseDocument(text, { comments: true, duplicateKeys: "last" })
    .comments.filter((note) => note.text.trim() !== "")
    .map((note) => ({ pointer: note.path.reduce<string>((at, key) => pointer(at, key), ""), text: note.text }))
