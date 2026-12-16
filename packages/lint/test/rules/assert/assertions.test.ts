/* oxlint-disable unicorn/no-thenable -- declarative rules name their checks `then` */
// Each assertion of declarative rules: passing, failing, absent and wrong-type subjects, items of arrays and keys, and
// the messages and places of their results (\`pointer message\`, the pointer from the document's root).

import { describe, expect, it } from "vite-plus/test"
import { run } from "../assert-support.ts"

const DOC = {
  openapi: "3.1.0",
  info: {
    title: "Pets",
    version: "1",
    description: "",
    "x-list": ["b", "a", "b"],
    "x-n": 5,
    "x-null": null,
    "x-obj": { a: 1 },
  },
  paths: {},
  "x-ref": { $ref: "#/components/schemas/Pet" },
  "x-bad": { $ref: "#/components/schemas/Nope" },
  components: { schemas: { Pet: { type: "object" }, Free: { type: "string" } } },
}

/** The results of one check on the document's root. */
const results = (check: Record<string, unknown>): string[] => run({ on: "Api", then: check }, DOC)

describe("presence assertions decide about absent subjects", () => {
  it("reports what fails, and only that", () => {
    expect(results({ field: "info.title", defined: true })).toEqual([])
    expect(results({ field: "info.contact", defined: true })).toEqual(['/info/contact "info" has no "contact"'])
    expect(results({ field: "info.title", defined: false })).toEqual(['/info/title "title" is not allowed'])
    expect(results({ field: "info.contact", undefined: true })).toEqual([])
    expect(results({ field: "info.title", undefined: true })).toEqual(['/info/title "title" is not allowed'])
    expect(results({ field: "info.contact", undefined: false })).toEqual(['/info/contact "info" has no "contact"'])
    expect(results({ field: "info.description", truthy: true })).toEqual([
      '/info/description "info" has no "description"',
    ])
    expect(results({ field: "info.contact", truthy: true })).toEqual(['/info/contact "info" has no "contact"'])
    expect(results({ field: "info.title", falsy: true })).toEqual(['/info/title "title" is "Pets", not a falsy value'])
    expect(results({ field: "info.x-obj", falsy: true })).toEqual([
      '/info/x-obj "x-obj" is an object, not a falsy value',
    ])
    expect(results({ field: "info.contact", falsy: true })).toEqual([])
    expect(results({ field: "info.description", nonEmpty: true })).toEqual([
      '/info/description "info" has an empty "description"',
    ])
    expect(results({ field: "info.x-null", nonEmpty: true })).toEqual(['/info/x-null "info" has no "x-null"'])
    expect(results({ field: "info.contact", nonEmpty: true })).toEqual(['/info/contact "info" has no "contact"'])
    expect(results({ field: "info.title", nonEmpty: false })).toEqual(['/info/title "title" is not empty'])
    expect(results({ field: "info.x-null", nonEmpty: false })).toEqual([])
    expect(results({ field: "@key", defined: true })).toEqual([" The document is missing"])
  })
})

describe("member assertions need an object", () => {
  it("reports what fails, and only that", () => {
    expect(results({ field: "info", or: ["a", "b"] })).toEqual(['/info "info" has neither "a" nor "b"'])
    expect(results({ field: "info", or: ["a", "b", "c"] })).toEqual(['/info "info" has none of "a", "b" or "c"'])
    expect(results({ field: "info", or: ["title", "b"] })).toEqual([])
    expect(results({ field: "info.title", or: ["a", "b"] })).toEqual(['/info/title "title" is a string, not an object'])
    expect(results({ field: "info.contact", or: ["a", "b"] })).toEqual([])
    expect(results({ field: "info", xor: ["title", "version"] })).toEqual([
      '/info "info" has both "title" and "version"',
    ])
    expect(results({ field: "info", xor: ["title", "version", "description"] })).toEqual([
      '/info "info" has "title", "version" and "description"; only one is allowed',
    ])
    expect(results({ field: "info", xor: ["a", "b"] })).toEqual(['/info "info" has neither "a" nor "b"'])
    expect(results({ field: "info", requireAll: ["title", "a", "b"] })).toEqual([
      '/info/a "info" has no "a"',
      '/info/b "info" has no "b"',
    ])
    expect(results({ field: "info", mutuallyExclusive: ["title", "version"] })).toEqual([
      '/info "info" has both "title" and "version"',
    ])
    expect(results({ field: "info", mutuallyRequired: ["title", "a", "b"] })).toEqual([
      '/info "info" has "title" without "a" and "b"',
    ])
    expect(results({ field: "info", mutuallyRequired: ["a", "b"] })).toEqual([])
    expect(results({ field: "info", mutuallyRequired: ["x-null", "title"] })).toEqual([])
  })
})

describe("item assertions check each item and key", () => {
  it("reports what fails, and only that", () => {
    expect(results({ field: "info.title", pattern: "^P" })).toEqual([])
    expect(results({ field: "info.title", pattern: "^p" })).toEqual([
      '/info/title Value "Pets" of "title" does not match "^p"',
    ])
    expect(results({ field: "info.title", pattern: "/^p/i" })).toEqual([])
    expect(results({ field: "info.title", notPattern: "^P" })).toEqual([
      '/info/title Value "Pets" of "title" matches "^P"',
    ])
    expect(results({ field: "info.x-n", pattern: "^P" })).toEqual([
      '/info/x-n Value 5 of "x-n" is a number, not a string',
    ])
    expect(results({ field: "info.x-list", pattern: "^a" })).toEqual([
      '/info/x-list/0 Item "b" of "x-list" does not match "^a"',
      '/info/x-list/2 Item "b" of "x-list" does not match "^a"',
    ])
    expect(results({ field: "info", keys: true, pattern: "^x-" })).toEqual([
      '/info/title Key "title" of "info" does not match "^x-"',
      '/info/version Key "version" of "info" does not match "^x-"',
      '/info/description Key "description" of "info" does not match "^x-"',
    ])
    expect(results({ field: "info.contact", pattern: "^P" })).toEqual([])
    expect(results({ field: "info.title", casing: "pascal" })).toEqual([])
    expect(results({ field: "info.title", casing: "camel" })).toEqual([
      '/info/title Value "Pets" of "title" is not camelCase',
    ])
    expect(results({ field: "info.x-list", casing: "upper-snake" })).toEqual([
      '/info/x-list/0 Item "b" of "x-list" is not UPPER_SNAKE_CASE',
      '/info/x-list/1 Item "a" of "x-list" is not UPPER_SNAKE_CASE',
      '/info/x-list/2 Item "b" of "x-list" is not UPPER_SNAKE_CASE',
    ])
    expect(results({ field: "info", keys: true, casing: "kebab" })).toEqual([])
    expect(results({ field: "info.version", casing: { type: "flat", digits: false } })).toEqual([
      '/info/version Value "1" of "version" is not flatcase without digits',
    ])
    expect(results({ field: "info.x-n", casing: "flat" })).toEqual([
      '/info/x-n Value 5 of "x-n" is a number, not a string',
    ])
    expect(results({ field: "info.title", enum: ["Pets"] })).toEqual([])
    expect(results({ field: "info.title", enum: ["A"] })).toEqual(['/info/title Value "Pets" of "title" is not "A"'])
    expect(results({ field: "info.title", enum: ["A", "B"] })).toEqual([
      '/info/title Value "Pets" of "title" is not one of "A" or "B"',
    ])
    expect(results({ field: "info.x-list", enum: ["a"] })).toEqual([
      '/info/x-list/0 Item "b" of "x-list" is not "a"',
      '/info/x-list/2 Item "b" of "x-list" is not "a"',
    ])
    expect(results({ field: "info.x-obj", enum: [{ a: 1 }] })).toEqual([])
    expect(results({ field: "info.title", disallowed: ["Pets"] })).toEqual([
      '/info/title Value "Pets" of "title" is not allowed',
    ])
    expect(results({ field: "info.x-list", disallowed: ["b"] })).toEqual([
      '/info/x-list/0 Item "b" of "x-list" is not allowed',
      '/info/x-list/2 Item "b" of "x-list" is not allowed',
    ])
    expect(results({ field: "info", keys: true, disallowed: ["title"] })).toEqual([
      '/info/title Key "title" of "info" is not allowed',
    ])
    expect(results({ field: "info.title", pattern: "^z", message: "custom" })).toEqual(["/info/title custom"])
  })
})

describe("value assertions check the subject as a whole", () => {
  it("reports what fails, and only that", () => {
    expect(results({ field: "info.title", const: "Pets" })).toEqual([])
    expect(results({ field: "info.title", const: "X" })).toEqual(['/info/title "title" is "Pets", not "X"'])
    expect(results({ field: "info.x-obj", const: { a: 2 } })).toEqual(['/info/x-obj "x-obj" is {"a":1}, not {"a":2}'])
    expect(results({ field: "info.title", minLength: 4 })).toEqual([])
    expect(results({ field: "info.title", minLength: 5 })).toEqual([
      '/info/title "title" has 4 characters, fewer than 5',
    ])
    expect(results({ field: "info.x-list", maxLength: 2 })).toEqual(['/info/x-list "x-list" has 3 items, more than 2'])
    expect(results({ field: "info.x-obj", maxLength: 0 })).toEqual(['/info/x-obj "x-obj" has 1 member, more than 0'])
    expect(results({ field: "info", keys: true, maxLength: 2 })).toEqual(['/info "info" has 7 keys, more than 2'])
    expect(results({ field: "info.x-n", minLength: 1 })).toEqual([
      '/info/x-n "x-n" is a number, not a string, an array or an object',
    ])
    expect(results({ field: "info.title", length: 4 })).toEqual([])
    expect(results({ field: "info.title", length: 1 })).toEqual(['/info/title "title" has 4 characters, not 1'])
    expect(results({ field: "info.title", length: { min: 1, max: 3 } })).toEqual([
      '/info/title "title" has 4 characters, more than 3',
    ])
    expect(results({ field: "info.title", length: { min: 5 } })).toEqual([
      '/info/title "title" has 4 characters, fewer than 5',
    ])
    expect(results({ field: "info.x-list", contains: ["a", "c", "d"] })).toEqual([
      '/info/x-list "x-list" does not contain "c"',
      '/info/x-list "x-list" does not contain "d"',
    ])
    expect(results({ field: "info.title", contains: ["a"] })).toEqual(['/info/title "title" is a string, not an array'])
    expect(results({ field: "info.x-list", sortOrder: "asc" })).toEqual([
      '/info/x-list/1 "x-list" is not in ascending order: "b" comes before "a"',
    ])
    expect(results({ field: "info.x-list", sortOrder: "desc" })).toEqual([
      '/info/x-list/2 "x-list" is not in descending order: "a" comes before "b"',
    ])
    expect(results({ field: "info", keys: true, sortOrder: "asc" })).toEqual([
      '/info/description "info" is not in ascending order: "version" comes before "description"',
    ])
    expect(results({ field: "info.title", sortOrder: "asc" })).toEqual([
      '/info/title "title" is a string, not an array',
    ])
    expect(results({ field: "info.x-list", sortOrder: { direction: "asc", property: "n" } })).toEqual([
      '/info/x-list "x-list" has values of "n" that are not all strings or all numbers',
    ])
  })
})

describe("document assertions", () => {
  it("reports what fails, and only that", () => {
    expect(results({ field: "info.version", format: "date" })).toEqual([
      '/info/version Value "1" of "version" is not a valid "date"',
    ])
    expect(results({ field: "info.x-n", format: "date" })).toEqual([])
    expect(results({ field: "info.x-n", format: "int32" })).toEqual([])
    expect(results({ field: "info.title", format: "int32" })).toEqual([])
    expect(results({ field: "info", schema: { type: "object", required: ["zzz"] } })).toEqual([
      '/info "info" does not match the schema: Object must have required property "zzz"',
    ])
    expect(results({ field: "info", schema: { properties: { "x-n": { maximum: 3 } } } })).toEqual([
      '/info/x-n "info" does not match the schema: "x-n" property must be <= 3',
    ])
    expect(results({ field: "info", schema: { type: "object" } })).toEqual([])
    expect(results({ field: "x-ref", ref: true })).toEqual([])
    expect(results({ field: "info", ref: true })).toEqual(['/info "info" is not a reference'])
    expect(results({ field: "x-ref", ref: false })).toEqual([
      '/x-ref "x-ref" is a reference to "#/components/schemas/Pet"',
    ])
    expect(results({ field: "x-ref", ref: "Pet$" })).toEqual([])
    expect(results({ field: "x-ref", ref: "Cat$" })).toEqual([
      '/x-ref Reference "#/components/schemas/Pet" does not match "Cat$"',
    ])
    expect(results({ field: "info", ref: "Cat$" })).toEqual(['/info "info" is not a reference matching "Cat$"'])
    expect(results({ field: "x-ref", references: "resolvable" })).toEqual([])
    expect(results({ field: "x-bad", references: "resolvable" })).toEqual([
      '/x-bad Reference "#/components/schemas/Nope" does not resolve',
    ])
    expect(results({ field: "info", references: "resolvable" })).toEqual([])
    expect(results({ field: "/components/schemas/Pet", references: "used" })).toEqual([])
    expect(results({ field: "/components/schemas/Free", references: "used" })).toEqual([
      '/components/schemas/Free "Free" is not referenced',
    ])
    expect(results({ field: "/components/schemas/Pet", references: "unused" })).toEqual([
      '/components/schemas/Pet "Pet" is referenced',
    ])
    expect(results({ field: "info.x-list", unique: "Api" })).toEqual([
      '/info/x-list/2 Item "b" of "x-list" is not unique in the API',
    ])
    expect(results({ field: "info", count: { path: "x-*", min: 5 } })).toEqual([
      '/info "info" has 4 places matching "x-*", fewer than 5',
    ])
    expect(results({ field: "info", count: { path: "x-*", max: 1 } })).toEqual([
      '/info "info" has 4 places matching "x-*", more than 1',
    ])
    expect(results({ field: "info.contact", count: { path: "*", min: 1 } })).toEqual([
      '/info/contact "contact" has 0 places matching "*", fewer than 1',
    ])
  })
})

describe("subjects, negation and messages", () => {
  it("reports what fails, and only that", () => {
    expect(results({ not: { field: "info.title", defined: true } })).toEqual([
      ' The document passes the negated check {"field":"info.title","defined":true}',
    ])
  })
})

describe("edges of the assertions", () => {
  it("decide on empty nodes, passing values and shared objects", () => {
    const shared = { $ref: "#/components/schemas/Pet" }
    const doc = {
      openapi: "3.1.0",
      info: {
        title: "T",
        version: "1",
        "x-empty": {},
        "x-none": [],
        "x-sorted": [1, 2, 2, 3],
        "x-items": [{ n: "b" }, { n: "a" }],
      },
      paths: {},
      "x-a": shared,
      "x-b": shared,
      components: { schemas: { Pet: { type: "object" } } },
    }
    const on = (kind: string, check: Record<string, unknown>): string[] => run({ on: kind, then: check }, doc)
    expect(on("oas:Paths", { nonEmpty: true })).toEqual(['/paths "paths" is empty'])
    expect(on("Api", { field: "info.x-empty", nonEmpty: true })).toEqual([
      '/info/x-empty "info" has an empty "x-empty"',
    ])
    expect(on("Api", { field: "info.title", nonEmpty: true })).toEqual([])
    expect(on("Api", { field: "info.x-none", nonEmpty: true })).toEqual(['/info/x-none "info" has an empty "x-none"'])
    expect(on("Api", { field: "info.title", notPattern: "^z" })).toEqual([])
    expect(on("Api", { field: "info.title", pattern: "/^t/i" })).toEqual([])
    expect(on("Api", { field: "info.title", pattern: "/" })).toEqual([
      '/info/title Value "T" of "title" does not match "/"',
    ])
    expect(on("Api", { field: "info.x-items", sortOrder: { direction: "desc", property: "n" } })).toEqual([])
    expect(on("Api", { field: "info.x-items", sortOrder: { direction: "asc", property: "n" } })).toEqual([
      '/info/x-items/1 "x-items" is not in ascending order: "b" comes before "a"',
    ])
    expect(on("Api", { field: "info", xor: ["title", "a"] })).toEqual([])
    expect(on("Api", { field: "info", mutuallyExclusive: ["title", "a"] })).toEqual([])
    expect(on("Api", { field: "info", requireAll: ["title", "version"] })).toEqual([])
    expect(on("Api", { field: "info.title", keys: true, pattern: "^T" })).toEqual([])
    expect(on("Api", { field: "info.x-sorted", sortOrder: "asc" })).toEqual([])
    expect(on("Api", { field: "info.title", references: "resolvable" })).toEqual([])
    expect(on("Api", { field: "/components/schemas/Pet", references: "used" })).toEqual([])
    expect(on("Api", { field: "info", schema: {} })).toEqual([])
  })
})
