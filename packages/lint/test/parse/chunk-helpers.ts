// Shared by the chunk tests: a small module whose own files import each other, a bundled file and an own copy of a
// bundled file, and the comparison of a chunked build with one build.

import { codePointCompare } from "../../src/core/index.ts"
import { expect } from "vite-plus/test"
import { buildChunk } from "../../src/parse/proto/chunk.ts"
import type { ProtoDocument } from "../../src/parse/proto/document.ts"
import { memoryProtoIO } from "../../src/parse/proto/io.ts"
import type { ProtoIO } from "../../src/parse/proto/io.ts"
import { loadProtoModule } from "../../src/parse/proto/module.ts"
import { findProtoModules } from "../../src/parse/proto/modules.ts"
import type { ChunkRunner } from "../../src/parse/proto/parallel.ts"

const sortedText = (items: readonly unknown[]): string[] =>
  items.map((item) => JSON.stringify(item)).sort(codePointCompare)

const byFirst = (a: readonly [string, string], b: readonly [string, string]): number => codePointCompare(a[0], b[0])

export const MODULE: Record<string, string> = {
  "/m/a/v1/a.proto": [
    'syntax = "proto3";',
    "package a.v1;",
    'import "b/v1/b.proto";',
    'import "google/type/date.proto";',
    'import "google/protobuf/duration.proto";',
    "// An A.",
    "message A {",
    "  // buf:lint:ignore FIELD_LOWER_SNAKE_CASE",
    "  b.v1.B bValue = 1;",
    "  google.type.Date d = 2;",
    "  google.protobuf.Duration t = 3 [(b.v1.tag) = 'x'];",
    "  enum Inner { INNER_UNSPECIFIED = 0; }",
    "}",
    "enum E { E_UNSPECIFIED = 0; }",
  ].join("\n"),
  "/m/b/v1/b.proto": [
    'syntax = "proto3";',
    "package b.v1;",
    'import "google/protobuf/descriptor.proto";',
    "message B { string id = 1; }",
    "enum Kind { KIND_UNSPECIFIED = 0; }",
    "extend google.protobuf.FieldOptions { string tag = 50001; }",
  ].join("\n"),
  "/m/c/v1/c.proto": [
    'syntax = "proto3";',
    "package c.v1;",
    'import "a/v1/a.proto";',
    'import "google/protobuf/timestamp.proto";',
    'option go_package = "example.com/c";',
    "service CService { rpc Get(a.v1.A) returns (a.v1.A); }",
    "message Stamp { google.protobuf.Timestamp at = 1; }",
  ].join("\n"),
  // an import found nowhere: a missing-import issue, the same either way
  "/m/d/v1/d.proto": [
    'syntax = "proto3";',
    "package d.v1;",
    'import "nowhere/v1/x.proto";',
    'import "google/api/annotations.proto";',
  ].join("\n"),
  // an own copy of a bundled file: it wins over the bundle, in every chunk
  "/m/google/type/date.proto": [
    'syntax = "proto3";',
    "package google.type;",
    "message Date { int32 year = 1; string era = 9; }",
  ].join("\n"),
}

export const pointerPath = (pointer: string): string[] =>
  pointer
    .slice(2)
    .split("/")
    .map((token) => token.replaceAll("~1", "/").replaceAll("~0", "~"))

/** Two documents agree: data with key order, issues and directives, files, every location. */
export const expectSame = (chunked: ProtoDocument, single: ProtoDocument): void => {
  expect(JSON.stringify(chunked.data)).toBe(JSON.stringify(single.data))
  expect(sortedText(chunked.issues)).toEqual(sortedText(single.issues))
  expect(sortedText(chunked.directives)).toEqual(sortedText(single.directives))
  expect([...chunked.files].sort(byFirst)).toEqual([...single.files].sort(byFirst))
  for (const pointer of Object.keys(single.sourceMap).filter((key) => key !== "#"))
    expect(chunked.locate(pointerPath(pointer), false)).toEqual(single.locate(pointerPath(pointer), false))
}

/** A runner building chunks in this thread through `io`, counting its calls. */
export const counting = (io: ProtoIO): ChunkRunner & { calls: number } => {
  const run = Object.assign(
    (input: Parameters<ChunkRunner>[0]) => {
      run.calls++
      return buildChunk(input, io)
    },
    { calls: 0 },
  )
  return run
}

export const loadBoth = async (files: Record<string, string>, workers = 2) => {
  const io = memoryProtoIO(files)
  const [module] = await findProtoModules(Object.keys(files)[0]?.split("/").slice(0, 2).join("/") ?? "/", io)
  if (module === undefined) throw new Error("no module")
  const single = await loadProtoModule(module, { io })
  const run = counting(io)
  const chunked = await loadProtoModule(module, { io, workers, chunkBytes: 1, runChunk: run })
  return { single, chunked, calls: run.calls }
}
