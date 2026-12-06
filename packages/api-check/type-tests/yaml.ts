// Type tests of `@aspec/yaml` (the writer and `parse`) and `@aspec/yaml/emit` (the writer alone; the internal
// `/spectral` entry is not tested here).

import { expectTypeOf } from "expect-type"
import {
  parse,
  stringify,
  yamlKey,
  yamlScalar,
  YamlSyntaxError,
  type FlowStyle,
  type ParseOptions,
  type ScalarOptions,
  type Span,
  type StringifyOptions,
} from "@aspec/yaml"
import * as emit from "@aspec/yaml/emit"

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
expectTypeOf<NonNullable<ParseOptions["schema"]>>().toEqualTypeOf<"core" | "yaml-1.1">()
expectTypeOf<NonNullable<ParseOptions["duplicateKeys"]>>().toEqualTypeOf<"error" | "first" | "last">()
expectTypeOf<NonNullable<ParseOptions["merge"]>>().toEqualTypeOf<boolean>()
// @ts-expect-error not in the parser's entry: the writer's entry has no parser
type NoParse = typeof import("@aspec/yaml/emit").parse
// @ts-expect-error not a schema
parse("a", { schema: "json" })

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
type NoError = typeof import("@aspec/yaml/emit").YamlSyntaxError

// @ts-expect-error yamlScalar writes scalars only
yamlScalar({ a: 1 })
// @ts-expect-error a key is a string
yamlKey(1)
// @ts-expect-error not a style
stringify(1, { quote: "plain" })
