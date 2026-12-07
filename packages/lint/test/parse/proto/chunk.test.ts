// A module built in chunks (in this thread) gives the document, issues, directives, files and locations of one build.

import { codePointCompare } from "../../../src/core/index.ts"
import { describe, expect, it } from "vite-plus/test"
import { expectSame, loadBoth, MODULE } from "../chunk-helpers.ts"
import { buildChunk } from "../../../src/parse/proto/chunk.ts"
import { memoryProtoIO } from "../../../src/parse/proto/io.ts"

describe("a module built in chunks", () => {
  it("is the document of one build", async () => {
    for (const workers of [2, 3, 4]) {
      const { single, chunked, calls } = await loadBoth(MODULE, workers)
      expect(calls).toBe(workers)
      expectSame(chunked, single)
      expect(Object.keys(chunked.sourceMap)).toEqual(expect.arrayContaining(Object.keys(single.sourceMap)))
    }
  })

  it("keeps only what the chunk alone can tell", async () => {
    const io = memoryProtoIO(MODULE)
    const own = Object.keys(MODULE)
      .map((file) => [file.slice(3), file] as const)
      .sort((a, b) => codePointCompare(a[0], b[0]))
    const output = await buildChunk(
      { entry: ["c/v1/c.proto"], own, searched: ["/m"], imports: "user", allowBuf: true },
      io,
    )
    // own files of other chunks are dropped, bundled files referenced through them are kept
    expect(Object.keys(output.document["files"] as object)).toEqual([
      "google/protobuf/duration.proto",
      "google/protobuf/timestamp.proto",
      "c/v1/c.proto",
    ])
    // the own copy of date.proto came as a bundle override, the other own files through the loader
    expect(output.read).toEqual([
      ["a/v1/a.proto", "/m/a/v1/a.proto"],
      ["b/v1/b.proto", "/m/b/v1/b.proto"],
    ])
    // descriptor.proto emits nothing: its place in the order comes from its text
    expect(output.order).toEqual([
      "google/protobuf/descriptor.proto",
      "b/v1/b.proto",
      "google/type/date.proto",
      "google/protobuf/duration.proto",
      "a/v1/a.proto",
      "google/protobuf/timestamp.proto",
      "c/v1/c.proto",
    ])
  })
})
