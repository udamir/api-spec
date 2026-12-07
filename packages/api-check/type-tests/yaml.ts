// Type tests of `@api-spec/yaml` (the writer, `parse`, `parseDocument` and `patch`) and `@api-spec/yaml/emit` (the writer alone;
// the internal `/spectral` entry is not tested here).

import { expectTypeOf } from "expect-type"
import {
  parse,
  parseDocument,
  patch,
  stringify,
  yamlKey,
  yamlScalar,
  YamlSyntaxError,
  type DocumentOptions,
  type FlowStyle,
  type ParseOptions,
  type Path,
  type PatchResult,
  type ScalarOptions,
  type Span,
  type StringifyOptions,
  type YamlComment,
  type YamlDocument,
  type YamlEdit,
  type YamlInput,
  type YamlIssue,
} from "@api-spec/yaml"
import * as emit from "@api-spec/yaml/emit"

expectTypeOf(stringify).toEqualTypeOf(emit.stringify)
expectTypeOf(yamlScalar).toEqualTypeOf(emit.yamlScalar)
expectTypeOf(yamlKey).toEqualTypeOf(emit.yamlKey)
expectTypeOf<ScalarOptions>().toEqualTypeOf<emit.ScalarOptions>()

expectTypeOf(stringify({ a: [1, "x"] })).toBeString()
expectTypeOf(stringify).parameter(0).toBeUnknown()
expectTypeOf(stringify).parameter(1).toEqualTypeOf<StringifyOptions | undefined>()
expectTypeOf(yamlScalar("a", { multiline: "folded", lineWidth: 80, indent: 4 })).toBeString()
expectTypeOf(yamlScalar).parameter(0).toEqualTypeOf<string | number | boolean | null>()
expectTypeOf(yamlKey("a", { key: "single", quote: "double" })).toBeString()

const options: StringifyOptions = { string: "plain", quote: "single", multiline: "literal", key: "double", lineWidth: 0, indent: 2 }
expectTypeOf(options).toMatchTypeOf<ScalarOptions>()
expectTypeOf<NonNullable<ScalarOptions["string"]>>().toEqualTypeOf<FlowStyle>()
expectTypeOf<NonNullable<ScalarOptions["quote"]>>().toEqualTypeOf<"single" | "double">()
expectTypeOf<NonNullable<ScalarOptions["multiline"]>>().toEqualTypeOf<"literal" | "folded" | "plain" | "single" | "double">()

expectTypeOf(parse("a: 1")).toBeUnknown()
expectTypeOf(parse("a: 1", { all: true })).toEqualTypeOf<unknown[]>()
expectTypeOf(parse("a: 1", { all: false, schema: "core" })).toBeUnknown()
expectTypeOf(parse("a: 1", { schema: "yaml-1.1", merge: true, duplicateKeys: "first" })).toBeUnknown()
declare const all: boolean
expectTypeOf(parse("a: 1", { all })).toBeUnknown()
expectTypeOf(parse(new Uint8Array(), { schema: "json", maps: true })).toBeUnknown()
expectTypeOf(parse).parameter(0).toEqualTypeOf<YamlInput>()
expectTypeOf<YamlInput>().toEqualTypeOf<string | Uint8Array>()
expectTypeOf<NonNullable<ParseOptions["schema"]>>().toEqualTypeOf<"core" | "json" | "failsafe" | "yaml-1.1">()
expectTypeOf<NonNullable<ParseOptions["maps"]>>().toEqualTypeOf<boolean>()
expectTypeOf<NonNullable<ParseOptions["duplicateKeys"]>>().toEqualTypeOf<"error" | "first" | "last">()
expectTypeOf<NonNullable<ParseOptions["merge"]>>().toEqualTypeOf<boolean>()
// @ts-expect-error not in the parser's entry: the writer's entry has no parser
type NoParse = typeof import("@api-spec/yaml/emit").parse
// @ts-expect-error not a schema
parse("a", { schema: "yaml-1.2" })

const error = {} as YamlSyntaxError
expectTypeOf(error).toMatchTypeOf<SyntaxError>()
expectTypeOf(error.code).toBeString()
expectTypeOf(error.span).toEqualTypeOf<Span>()
expectTypeOf<Span>().toEqualTypeOf<{
  readonly start: number
  readonly end: number
  readonly line: number
  readonly column: number
  readonly endLine: number
  readonly endColumn: number
}>()
// @ts-expect-error not exported from the writer's entry
type NoError = typeof import("@api-spec/yaml/emit").YamlSyntaxError

// @ts-expect-error yamlScalar writes scalars only
yamlScalar({ a: 1 })
// @ts-expect-error a key is a string
yamlKey(1)
// @ts-expect-error not a style
stringify(1, { quote: "plain" })

const document = parseDocument("a: 1", { jsonModel: true, comments: true, duplicateKeys: "first", schema: "core" })
expectTypeOf(document).toEqualTypeOf<YamlDocument>()
expectTypeOf(parseDocument).parameter(1).toEqualTypeOf<DocumentOptions | undefined>()
expectTypeOf<DocumentOptions>().toMatchTypeOf<ParseOptions>()
expectTypeOf(document.data).toBeUnknown()
expectTypeOf(document.errors).toEqualTypeOf<readonly YamlIssue[]>()
expectTypeOf(document.warnings).toEqualTypeOf<readonly YamlIssue[]>()
expectTypeOf(document.comments).toEqualTypeOf<readonly YamlComment[]>()
expectTypeOf(document.locate(["a", 0])).toEqualTypeOf<Span | undefined>()
expectTypeOf(document.locate(["a"], { key: true })).toEqualTypeOf<Span | undefined>()
expectTypeOf(document.tag(["a", 0])).toEqualTypeOf<string | undefined>()
expectTypeOf(parseDocument).parameter(0).toEqualTypeOf<YamlInput>()
expectTypeOf<Path>().toEqualTypeOf<readonly (string | number)[]>()
expectTypeOf<YamlIssue["span"]>().toEqualTypeOf<Span>()
expectTypeOf<YamlIssue["related"]>().toEqualTypeOf<readonly Span[] | undefined>()
expectTypeOf<YamlComment["placement"]>().toEqualTypeOf<"before" | "key" | "after">()
// @ts-expect-error not in the writer's entry
type NoDocument = typeof import("@api-spec/yaml/emit").parseDocument
// @ts-expect-error a path holds keys and indexes
document.locate([true])

// the writer's key order and comments, also in the writer's entry
expectTypeOf<emit.StringifyOptions>().toEqualTypeOf<StringifyOptions>()
expectTypeOf<emit.Path>().toEqualTypeOf<Path>()
expectTypeOf<emit.YamlComment>().toEqualTypeOf<YamlComment>()
expectTypeOf<NonNullable<StringifyOptions["keys"]>>().toEqualTypeOf<(value: object, path: Path) => readonly string[]>()
expectTypeOf<NonNullable<StringifyOptions["comments"]>>().toEqualTypeOf<readonly YamlComment[]>()
expectTypeOf(stringify({ a: 1 }, { keys: () => ["a"], comments: document.comments })).toBeString()

// comment-preserving edits
const edits: YamlEdit[] = [
  { op: "set", path: ["a"], value: 1 },
  { op: "insert", path: ["b"], value: [], before: "a" },
  { op: "insert", path: ["l", "-"], value: "x" },
  { op: "delete", path: ["l", 0] },
]
const result = patch("a: 1", edits, { quote: "single", keys: (value) => Object.keys(value).sort() })
expectTypeOf(result).toEqualTypeOf<PatchResult>()
expectTypeOf(patch).parameter(2).toEqualTypeOf<StringifyOptions | undefined>()
if (result.ok) expectTypeOf(result.text).toBeString()
else {
  expectTypeOf(result.index).toBeNumber()
  expectTypeOf(result.reason).toEqualTypeOf<"parse" | "missing" | "exists" | "not-container">()
  expectTypeOf(result.issues).toEqualTypeOf<readonly YamlIssue[]>()
}
// @ts-expect-error no move operation: a key order moves members, delete and insert move nodes
patch("a: 1", [{ op: "move", path: ["a"], to: ["b"] }])
// @ts-expect-error an insert names the member it goes before by key
patch("a: 1", [{ op: "insert", path: ["b"], value: 1, before: 0 }])
// @ts-expect-error not in the writer's entry
type NoPatch = typeof import("@api-spec/yaml/emit").patch
