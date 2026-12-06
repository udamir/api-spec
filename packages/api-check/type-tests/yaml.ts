// Type tests of `@aspec/yaml`.

import { expectTypeOf } from "expect-type"
import {
  AliasCycleError,
  KIND,
  load,
  parse,
  type Loaded,
  type Path,
  type Span,
  type YamlDiagnostic,
  type YamlDocument,
  type YamlError,
  type YamlNode,
} from "@aspec/yaml"

const doc = parse("a: [1, 2]\n")
expectTypeOf(doc).toEqualTypeOf<YamlDocument>()
expectTypeOf(doc.data).toBeUnknown()
expectTypeOf(doc.root).toEqualTypeOf<YamlNode | undefined>()
expectTypeOf(doc.errors).toEqualTypeOf<readonly YamlError[]>()
expectTypeOf(doc.diagnostics).toEqualTypeOf<readonly YamlDiagnostic[]>()
expectTypeOf(doc.hasRefs).toBeBoolean()
expectTypeOf(doc.size).toBeNumber()
expectTypeOf(doc.depth).toBeNumber()
expectTypeOf(doc.keys).parameter(0).toBeUnknown()
expectTypeOf(doc.keys(doc.data)).toEqualTypeOf<readonly string[] | undefined>()
expectTypeOf(doc.locate).parameters.toEqualTypeOf<[Path, boolean]>()
expectTypeOf(doc.locate(["a", 0], false)).toEqualTypeOf<Span | undefined>()
expectTypeOf(doc.locateKey(["a"], true)).toEqualTypeOf<Span | undefined>()

const loaded = load("a: 1")
expectTypeOf(loaded).toEqualTypeOf<Loaded>()
expectTypeOf(loaded.root).toBeUnknown()

const error = {} as YamlError
expectTypeOf(error.reason).toBeString()
expectTypeOf(error.isWarning).toBeBoolean()
expectTypeOf(error.line).toBeNumber()
expectTypeOf(error.column).toBeNumber()
expectTypeOf(error.toLineEnd).toBeBoolean()

const diagnostic = {} as YamlDiagnostic
expectTypeOf(diagnostic.code).toEqualTypeOf<"YAMLException" | "YAMLIncompatibleValue">()
expectTypeOf(diagnostic.severity).toEqualTypeOf<0 | 1>()

const node = {} as YamlNode
expectTypeOf(node.kind).toEqualTypeOf<number | undefined>()
expectTypeOf(KIND.SCALAR).toEqualTypeOf<0>()
expectTypeOf(new AliasCycleError("a")).toMatchTypeOf<RangeError>()

// @ts-expect-error parse takes a text
parse(1)
