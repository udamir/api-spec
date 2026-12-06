// The YAML test suite against the YAML 1.2 event parser: every valid case's events equal `test.event`, every invalid
// case throws a `YamlSyntaxError`.

import { existsSync } from "node:fs"
import { describe, expect, it } from "vite-plus/test"
import { YAML_TEST_SUITE } from "../corpora.ts"
import { eventCases, runCase } from "./suite.ts"

describe.skipIf(!existsSync(YAML_TEST_SUITE))("YAML test suite: events", () => {
  const cases = eventCases()

  it("has the 402 cases of data-2022-01-17", () => {
    expect(cases.filter((test) => !test.invalid)).toHaveLength(308)
    expect(cases.filter((test) => test.invalid)).toHaveLength(94)
  })

  for (const test of cases) {
    it(`${test.id} ${test.invalid ? "(invalid) " : ""}${test.name}`, () => {
      expect(runCase(test)).toEqual({ passed: true, detail: test.invalid ? expect.any(String) : "" })
    })
  }
})
