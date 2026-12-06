// The YAML test suite against `parse(text, { all: true })`: every valid case with `in.json` gives that data, every
// invalid case throws a `YamlSyntaxError`, every other valid case parses, except the cases whose data a JS object
// cannot hold (a collection as a key) and one with the empty key twice (a duplicate key).

import { existsSync } from "node:fs"
import { describe, expect, it } from "vite-plus/test"
import { YAML_TEST_SUITE } from "../corpora.ts"
import { dataCases, jsonStream, runDataCase } from "./suite.ts"

/** Valid cases that throw by design: `complex-key` (a collection as a key), and `duplicate-key` for 2JQS. */
const NOT_DATA: Readonly<Record<string, string>> = {
  "2JQS": "duplicate-key",
  "4FJ6": "complex-key",
  "6BFJ": "complex-key",
  "6PBE": "complex-key",
  "9MMW": "complex-key",
  KK5P: "complex-key",
  LX3P: "complex-key",
  "M2N8/00": "complex-key",
  "M2N8/01": "complex-key",
  M5DY: "complex-key",
  Q9WF: "complex-key",
  RZP5: "complex-key",
  SBG9: "complex-key",
  V9D5: "complex-key",
  X38W: "complex-key",
  XW4D: "complex-key",
}

describe.skipIf(!existsSync(YAML_TEST_SUITE))("YAML test suite, data", () => {
  const cases = existsSync(YAML_TEST_SUITE) ? dataCases() : []

  it("every case passes but the listed ones, which throw their listed code", () => {
    const failures: string[] = []
    for (const test of cases) {
      const result = runDataCase(test)
      const expected = NOT_DATA[test.id]
      if (expected === undefined ? !result.passed : !result.detail.startsWith(`${expected}:`))
        failures.push(`${test.id} ${result.detail}`)
    }
    expect(failures).toEqual([])
    expect(cases.filter((test) => test.json !== undefined && !test.invalid).length).toBe(279)
    expect(cases.filter((test) => test.invalid).length).toBe(94)
  })
})

describe("in.json streams", () => {
  it("splits concatenated JSON texts", () => {
    expect(jsonStream('{"a": "}"}\n[1, [2]]\n"x\\"y"\n3 null')).toEqual([{ a: "}" }, [1, [2]], 'x"y', 3, null])
    expect(jsonStream("")).toEqual([])
  })
})
