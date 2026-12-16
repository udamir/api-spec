// A rule's failure on the tree route: the failure of the stage that threw, at the visited node while the walk runs, at
// the root before and after it.

import { describe, expect, it } from "vite-plus/test"
import { defineRule } from "../../../src/core/index.ts"
import { results, runRules } from "../tree.ts"

const doc = { openapi: "3.1.0", info: { title: "t", version: "1" }, paths: { "/a": { get: { responses: {} } } } }

const boom = (): never => {
  throw new Error("boom")
}

describe("rule failures", () => {
  it("report the stage that threw, at the visited node in the walk and at the root outside it", () => {
    const sink = runRules(
      [
        defineRule({ id: "c", severity: "warn", kinds: ["Api"], create: boom }),
        defineRule({ id: "o", severity: "warn", kinds: ["Operation"], visit: boom }),
      ],
      doc,
    )
    expect(results(sink)).toEqual([
      'c  Rule "c": Function "create" threw an exception: boom',
      'o /paths/~1a/get Rule "o": Function "visit" threw an exception: boom',
    ])
  })
})
