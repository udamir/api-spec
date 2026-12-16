import { describe, expect, it } from "vite-plus/test"
import {
  aas2,
  aas2_0,
  aas2_6,
  aas3,
  aas3_0,
  aas3_1,
  ALL_FORMATS,
  arazzo1,
  arazzo1_0,
  arazzo1_1,
  detectableAsWritten,
  detectFormats,
  familyOf,
  graphapi,
  oas2,
  oas3,
  oas3_0,
  oas3_1,
  oas3_2,
  protoapi,
  versionOf,
} from "../../src/model/formats.ts"
import { documentTreeKey, treeKey } from "../../src/model/trees.ts"

const names = (data: unknown): string[] => [...detectFormats(data)].map((format) => format.displayName)

describe("detectFormats", () => {
  it.each([
    [{ swagger: "2.0" }, ["OpenAPI 2.0"]],
    [{ openapi: "3.0.3" }, ["OpenAPI 3.x", "OpenAPI 3.0"]],
    [{ openapi: "3.1.0" }, ["OpenAPI 3.x", "OpenAPI 3.1"]],
    [{ openapi: "3.2.0-rc1" }, ["OpenAPI 3.x", "OpenAPI 3.2"]],
    [{ openapi: "3.3.0" }, ["OpenAPI 3.x"]],
    [{ asyncapi: "2.0.0" }, ["AsyncAPI 2.x", "AsyncAPI 2.0"]],
    [{ asyncapi: "2.6.0" }, ["AsyncAPI 2.x", "AsyncAPI 2.6"]],
    [{ asyncapi: "3.0.0" }, ["AsyncAPI 3.x", "AsyncAPI 3.0"]],
    [{ asyncapi: "3.1.0" }, ["AsyncAPI 3.x", "AsyncAPI 3.1"]],
    [{ arazzo: "1.0.1" }, ["Arazzo 1.x", "Arazzo 1.0"]],
    [{ arazzo: "1.1.0" }, ["Arazzo 1.x", "Arazzo 1.1"]],
    [{ protoapi: "0.1" }, ["ProtoAPI"]],
    [{ protoapi: "0.1.2" }, ["ProtoAPI"]],
    [{ graphapi: "1.0" }, ["GraphAPI"]],
  ])("detects %j by its version member", (data, expected) => {
    expect(names(data)).toEqual(expected)
  })

  it.each([
    { swagger: "2" },
    { swagger: 2 },
    { openapi: "3.1" },
    { openapi: 3.1 },
    { openapi: "4.0.0" },
    { openapi: "3.1.x" },
    { asyncapi: "2.6" },
    { asyncapi: "1.2.0" },
    { arazzo: "1.0" },
    { arazzo: "2.0.0" },
    { protoapi: "1.0" },
    { graphapi: "one" },
    { info: {} },
    ["openapi", "3.1.0"],
    "openapi: 3.1.0",
    null,
  ])("detects nothing in %j: the version is not the specification's pattern", (data) => {
    expect(names(data)).toEqual([])
  })

  it("keeps the order of the given formats and matches only them", () => {
    expect([...detectFormats({ openapi: "3.1.0" }, [oas3_1, oas3, oas2])]).toEqual([oas3_1, oas3])
    expect(detectFormats({ openapi: "3.1.0" }, [oas2]).size).toBe(0)
    expect(ALL_FORMATS).toContain(graphapi)
  })
})

describe("familyOf and versionOf", () => {
  it.each([
    [[oas2], "openapi", "2.0"],
    [[oas3, oas3_0], "openapi", "3.0"],
    [[oas3_2, oas3], "openapi", "3.2"],
    [[oas3], "openapi", "3"],
    [[aas2, aas2_6], "asyncapi", "2.6"],
    [[aas2_0], "asyncapi", "2.0"],
    [[aas3, aas3_1], "asyncapi", "3.1"],
    [[aas3_0], "asyncapi", "3.0"],
    [[arazzo1, arazzo1_0], "arazzo", "1.0"],
    [[arazzo1_1], "arazzo", "1.1"],
    [[protoapi], "protoapi", "0"],
    [[graphapi], "graphapi", "1.0"],
    [[], "unknown", null],
  ] as const)("%j is %s %s", (formats, family, version) => {
    expect(familyOf(formats)).toBe(family)
    expect(versionOf(formats)).toBe(version)
  })

  it("ignores a predicate that is not a format of this module", () => {
    const custom = Object.assign(() => true, { displayName: "Custom" })
    expect(familyOf([custom])).toBe("unknown")
    expect(versionOf([custom, oas3])).toBe("3")
  })
})

describe("tree keys", () => {
  it("names the family and the most specific version", () => {
    expect(treeKey([oas3, oas3_1])).toBe("openapi 3.1")
    expect(documentTreeKey({ asyncapi: "2.6.0" })).toBe("asyncapi 2.6")
    expect(documentTreeKey({ arazzo: "1.1.0" })).toBe("arazzo 1.1")
    expect(documentTreeKey({ protoapi: "0.1" })).toBe("protoapi 0")
    expect(documentTreeKey({})).toBe("unknown ")
  })
})

describe("detectableAsWritten", () => {
  it("is true for an object root whose version members are not objects", () => {
    expect(detectableAsWritten({ openapi: "3.1.0" })).toBe(true)
    expect(detectableAsWritten({ openapi: null })).toBe(true)
  })

  it("is false for a reference root, a version member written as an object, or a root that is no object", () => {
    expect(detectableAsWritten({ $ref: "other.yaml" })).toBe(false)
    expect(detectableAsWritten({ openapi: { $ref: "#/x" } })).toBe(false)
    expect(detectableAsWritten([])).toBe(false)
  })
})
