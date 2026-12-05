/* oxlint-disable unicorn/no-thenable -- declarative rules name their checks `then` */
import { describe, expect, it } from "vite-plus/test"
import { oas, run } from "../../test/assert-support.ts"

const op = (members: Record<string, unknown>) => oas({ "/a": { get: { responses: {}, ...members } } })
const on = "oas:Operation"
const at = "/paths//a/get"

describe("presence assertions", () => {
  it.each([
    [{ field: "summary", defined: true }, {}, [`${at}/summary #{{print("property")}}must be defined`]],
    [{ field: "summary", defined: false }, { summary: "s" }, [`${at}/summary #{{print("property")}}must be undefined`]],
    [
      { field: "summary", undefined: true },
      { summary: "s" },
      [`${at}/summary #{{print("property")}}must be undefined`],
    ],
    [{ field: "summary", undefined: false }, { summary: "s" }, []],
    [{ field: "summary", truthy: true }, { summary: "" }, [`${at}/summary #{{print("property")}}must be truthy`]],
    [{ field: "summary", truthy: false }, { summary: "s" }, [`${at}/summary #{{print("property")}}must be falsy`]],
    [{ field: "summary", falsy: true }, { summary: "s" }, [`${at}/summary #{{print("property")}}must be falsy`]],
    [{ field: "summary", falsy: false }, {}, [`${at}/summary #{{print("property")}}must be truthy`]],
    [{ field: "tags", nonEmpty: true }, { tags: [] }, [`${at}/tags #{{print("property")}}must not be empty`]],
    [{ field: "tags", nonEmpty: true }, { tags: null }, [`${at}/tags #{{print("property")}}must not be empty`]],
    [{ field: "tags", nonEmpty: true }, { tags: "" }, [`${at}/tags #{{print("property")}}must not be empty`]],
    [{ field: "tags", nonEmpty: true }, { tags: ["a"] }, []],
    [{ field: "tags", nonEmpty: false }, { tags: ["a"] }, [`${at}/tags #{{print("property")}}must be empty`]],
  ])("%j on %j", (then, members, expected) => {
    expect(run({ on, then }, op(members))).toEqual(expected)
  })
})

describe("member assertions", () => {
  it.each([
    [{ or: ["summary", "description"] }, {}, [`${at} At least one of "summary" or "description" must be defined`]],
    [{ or: ["summary", "description"] }, { summary: "s" }, []],
    [{ xor: ["summary", "description"] }, {}, [`${at} At least one of "summary" or "description" must be defined`]],
    [
      { xor: ["summary", "description"] },
      { summary: "s", description: "d" },
      [`${at} Just one of "summary" and "description" must be defined`],
    ],
    [{ xor: ["summary", "description"] }, { description: "d" }, []],
    [
      { or: ["a", "b", "c", "d", "e"] },
      {},
      [`${at} At least one of "a" or "b" or "c" or 2 other properties must be defined`],
    ],
    [
      { requireAll: ["summary", "description"] },
      { summary: "s" },
      [`${at}/description #{{print("property")}}must be defined`],
    ],
    [
      { mutuallyExclusive: ["summary", "description"] },
      { summary: "s", description: "d" },
      [`${at} "summary" and "description" must not be defined together`],
    ],
    [{ mutuallyExclusive: ["summary", "description"] }, { summary: "s" }, []],
    [
      { mutuallyRequired: ["summary", "description"] },
      { description: "d" },
      [`${at} All or none of "summary", "description" must be defined`],
    ],
    [{ mutuallyRequired: ["summary", "description"] }, {}, []],
    [{ field: "summary", or: ["a", "b"] }, { summary: "s" }, []],
  ])("%j on %j", (then, members, expected) => {
    expect(run({ on, then }, op(members))).toEqual(expected)
  })
})

describe("value assertions", () => {
  it.each([
    [
      { field: "operationId", pattern: "^[a-z]+$" },
      { operationId: "Get" },
      [`${at}/operationId #{{print("value")}} must match the pattern "^[a-z]+$"`],
    ],
    [{ field: "operationId", pattern: "/^get$/i" }, { operationId: "GET" }, []],
    [
      { field: "operationId", notPattern: "_" },
      { operationId: "a_b" },
      [`${at}/operationId #{{print("value")}} must not match the pattern "_"`],
    ],
    [{ field: "operationId", pattern: "x" }, { operationId: 1 }, []],
    [
      { field: "tags", pattern: "^[a-z]+$" },
      { tags: ["ok", "No"] },
      [`${at}/tags/1 #{{print("value")}} must match the pattern "^[a-z]+$"`],
    ],
    [
      { field: "responses", keys: true, pattern: "^2" },
      { responses: { "200": {}, "404": {} } },
      [`${at}/responses/404 "404" must match the pattern "^2"`],
    ],
    [
      { field: "summary", keys: true, pattern: "x" },
      { summary: "s" },
      [`${at}/summary #{{print("value")}} must match the pattern "x"`],
    ],
    [{ field: "operationId", casing: "camel" }, { operationId: "get_pet" }, [`${at}/operationId must be camel case`]],
    [{ field: "operationId", casing: "camel" }, { operationId: "" }, []],
    [{ field: "operationId", casing: "camel" }, { operationId: 3 }, []],
    [
      { field: "operationId", casing: { type: "kebab", separator: { char: "/", allowLeading: true } } },
      { operationId: "/" },
      [],
    ],
    [
      { field: "operationId", casing: { type: "kebab", separator: { char: "/", allowLeading: true } } },
      { operationId: "/a/b-c" },
      [],
    ],
    [
      { field: "operationId", casing: { type: "kebab", separator: { char: "/" } } },
      { operationId: "/" },
      [`${at}/operationId must be kebab case`],
    ],
    [
      { field: "operationId", casing: { type: "macro", disallowDigits: true } },
      { operationId: "A1" },
      [`${at}/operationId must be macro case`],
    ],
    [
      { field: "x-level", enum: [1, 2] },
      { "x-level": 3 },
      [`${at}/x-level #{{print("value")}} must be equal to one of the allowed values: 1, 2`],
    ],
    [{ field: "x-level", enum: [1, 2] }, { "x-level": { a: 1 } }, []],
    [
      { field: "tags", enum: ["a"] },
      { tags: ["a", "b"] },
      [`${at}/tags/1 #{{print("value")}} must be equal to one of the allowed values: "a"`],
    ],
    [
      { field: "tags", disallowed: ["b"] },
      { tags: ["a", "b"] },
      [`${at}/tags/1 #{{print("value")}} must not be one of: "b"`],
    ],
    [{ field: "tags", disallowed: ["b"] }, { tags: [{}] }, []],
    [{ field: "x-v", const: { a: 1 } }, { "x-v": { a: 1 } }, []],
    [{ field: "x-v", const: "a" }, { "x-v": "b" }, [`${at}/x-v #{{print("value")}} must be equal to "a"`]],
    [
      { field: "summary", minLength: 3 },
      { summary: "ab" },
      [`${at}/summary #{{print("property")}}must have a length of at least 3`],
    ],
    [
      { field: "tags", minLength: 1 },
      { tags: [] },
      [`${at}/tags #{{print("property")}}must have a length of at least 1`],
    ],
    [
      { field: "responses", minLength: 1 },
      { responses: {} },
      [`${at}/responses #{{print("property")}}must have a length of at least 1`],
    ],
    [{ field: "x-n", minLength: 1 }, { "x-n": 0 }, []],
    [
      { field: "summary", maxLength: 1 },
      { summary: "ab" },
      [`${at}/summary #{{print("property")}}must have a length of at most 1`],
    ],
    [{ field: "summary", maxLength: 2 }, { summary: "ab" }, []],
    [{ field: "x-n", maxLength: 1 }, { "x-n": true }, []],
    [
      { field: "summary", length: 3 },
      { summary: "ab" },
      [`${at}/summary #{{print("property")}}must have a length of 3`],
    ],
    [{ field: "summary", length: 2 }, { summary: "ab" }, []],
    [
      { field: "x-n", length: { min: 2, max: 3 } },
      { "x-n": 5 },
      [`${at}/x-n #{{print("property")}}must be shorter than 3`],
    ],
    [{ field: "x-n", length: { min: 2 } }, { "x-n": 1 }, [`${at}/x-n #{{print("property")}}must be longer than 2`]],
    [{ field: "x-n", length: { max: 2 } }, { "x-n": 2 }, []],
    [{ field: "x-n", length: { min: 1 } }, { "x-n": false }, []],
    [
      { field: "tags", contains: ["a", "c"] },
      { tags: ["a", "b"] },
      [`${at}/tags #{{print("property")}}must contain "c"`],
    ],
    [{ field: "summary", contains: ["s"] }, { summary: "s" }, []],
    [{ field: "x-n", contains: ["s"] }, { "x-n": 1 }, []],
    [
      { field: "tags", sortOrder: "asc" },
      { tags: ["B", "a"] },
      [`${at}/tags #{{print("property")}}must be sorted in ascending order`],
    ],
    [{ field: "tags", sortOrder: "asc" }, { tags: ["a", "B", "c"] }, []],
    [
      { field: "tags", sortOrder: "desc" },
      { tags: [1, 2] },
      [`${at}/tags #{{print("property")}}must be sorted in descending order`],
    ],
    [{ field: "tags", sortOrder: "desc" }, { tags: [2, 1] }, []],
    [
      { field: "tags", sortOrder: "asc" },
      { tags: [1, "a"] },
      [`${at}/tags #{{print("property")}}must be sorted in ascending order`],
    ],
    [
      { field: "x-l", sortOrder: { direction: "asc", property: "n" } },
      { "x-l": [{ n: "b" }, { n: "a" }] },
      [`${at}/x-l #{{print("property")}}must be sorted in ascending order by "n"`],
    ],
    [
      { field: "x-l", sortOrder: { direction: "asc", property: "n" } },
      { "x-l": [1, 2] },
      [`${at}/x-l #{{print("property")}}must be sorted in ascending order by "n"`],
    ],
    [{ field: "x-l", sortOrder: "asc" }, { "x-l": "ba" }, []],
    [
      { field: "x-sunset", format: "date" },
      { "x-sunset": "soon" },
      [`${at}/x-sunset "x-sunset" property must match format "date"`],
    ],
    [{ field: "x-sunset", format: "date" }, { "x-sunset": "2027-01-31" }, []],
    [
      { field: "x-sunset", schema: { type: "string" } },
      { "x-sunset": 1 },
      [`${at}/x-sunset "x-sunset" property type must be string`],
    ],
    [{ schema: { required: ["summary"] } }, {}, [`${at} "get" property must have required property "summary"`]],
  ])("%j on %j", (then, members, expected) => {
    expect(run({ on, then }, op(members))).toEqual(expected)
  })
})

describe("absent subjects (D-69)", () => {
  it("skip value and member assertions; presence assertions decide", () => {
    expect(run({ on, then: { field: "summary", minLength: 3 } }, op({}))).toEqual([])
    expect(run({ on, then: { field: "summary", minLength: 3, optional: true } }, op({}))).toEqual([])
    expect(run({ on, then: { field: "x", or: ["a", "b"] } }, op({}))).toEqual([])
    expect(run({ on, then: { field: "summary", minLength: 3, defined: true } }, op({}))).toEqual([
      `${at}/summary #{{print("property")}}must be defined`,
    ])
    expect(run({ on, then: { field: "summary", minLength: 3, defined: false } }, op({}))).toEqual([])
    expect(run({ on, then: { field: "summary", minLength: 3, truthy: true } }, op({}))).toEqual([
      `${at}/summary #{{print("property")}}must be truthy`,
    ])
  })

  it("pass a `when` check of value assertions, as Redocly's `where`", () => {
    expect(run({ on, when: { field: "summary", pattern: "x" }, then: { falsy: true } }, op({}))).toEqual([
      `${at} #{{print("property")}}must be falsy`,
    ])
    expect(run({ on, when: { field: "summary", pattern: "x", defined: true }, then: { falsy: true } }, op({}))).toEqual(
      [],
    )
  })
})
