// The tree-rule ports of the buf rules (stage T6) on documents the rule tests do not cover: every port reports what its
// function reports (`lint` of the test helpers runs both and compares them).

import { describe, expect, it } from "vite-plus/test"
import { enumeration, lines, lint, message, method, protoDoc } from "../../proto/helpers.ts"
import { bufEnumFirstValueZero, bufEnumNoAllowAlias } from "../../../../src/rules/buf/structure.ts"
import { BUF_LINT_RULES } from "../../../../src/rules/buf/table.ts"
import { runBufFunction } from "../../../../src/rules/buf/rule.ts"
import { BUF_TREE_RULES } from "../../../../src/rules/buf/tree/index.ts"

/** Every rule function's ID. */
const functions = Object.values(BUF_LINT_RULES).flatMap((spec) => (spec.function === null ? [] : [spec]))

describe("BUF_TREE_RULES", () => {
  it("has a port for every implemented buf rule", () => {
    expect(Object.keys(BUF_TREE_RULES).sort()).toEqual(functions.map((spec) => spec.id).sort())
  })

  it("runs nothing for a function that is no buf rule's", () => {
    expect(runBufFunction(() => [], {}, undefined, undefined)).toEqual([])
  })
})

/**
 * A module with a bundled file, an element without a file, enums whose first value is no object or that have no values,
 * methods without types and a linted file that imports but declares nothing.
 */
const doc = protoDoc({
  files: {
    "a.proto": { package: "a.v1", imports: ["b.proto"] },
    "b.proto": { package: "b", bundled: true },
    "c.proto": { package: "c.v1", imports: ["a.proto"] },
  },
  services: {
    "a.FooService": { title: "FooService", file: "a.proto", methods: { Get: {}, List: method("a.M", "a.M") } },
    "b.bar_api": { title: "bar_api", file: "b.proto", methods: { get_bar: method("b.N", "b.N") } },
  },
  messages: {
    "a.M": message("a.proto", { BadName: { number: 1 } }),
    "b.N": message("b.proto", { BadName: { number: 1 } }),
    "x.Orphan": { type: "object", properties: { BadName: { number: 1 } } },
  },
  enums: {
    "a.First": { file: "a.proto", values: { BAD: "x", FIRST_ONE: { number: 1 } }, options: { allow_alias: true } },
    "a.Empty": { file: "a.proto" },
    "b.Bad": enumeration("b.proto", { BAD_ONE: 1 }, { options: { allow_alias: true } }),
  },
})

const documentWithoutFiles = protoDoc({ messages: { "a.M": message("a.proto", { BadName: { number: 1 } }) } })

describe("ports on unusual documents", () => {
  it("lint the files the document does not mark bundled, every rule as its function", () => {
    for (const spec of functions) {
      const fn = spec.function
      if (fn !== null) lint(fn, doc)
    }
    expect(lines(lint(bufEnumFirstValueZero, doc))).toEqual([
      'components/enums/a.First/values/FIRST_ONE/number → First enum value "FIRST_ONE" should have a numeric value of 0',
    ])
    expect(lines(lint(bufEnumNoAllowAlias, doc))).toEqual([
      'components/enums/a.First/options/allow_alias → Enum option "allow_alias" on enum "First" must be false.',
    ])
  })

  it("lint the listed files only", () => {
    for (const spec of functions) {
      const fn = spec.function
      if (fn !== null) lint(fn, doc, { files: ["c.proto"] })
    }
  })

  it("lint nothing in a document without files", () => {
    for (const spec of functions) {
      const fn = spec.function
      if (fn !== null) expect(lint(fn, documentWithoutFiles)).toEqual([])
    }
  })
})
