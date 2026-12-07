// A hosted Spectral function's failure (`FunctionFailure`) on the tree route: its own message, at its lint target while
// the walk runs, at the root before and after it; other exceptions are the failure of the stage that threw them.

import { describe, expect, it } from "vite-plus/test"
import { defineRule } from "../../../src/core/index.ts"
import { results, runRules } from "../tree.ts"
import { FunctionFailure } from "../../../src/engine/sink.ts"

const doc = { openapi: "3.1.0", info: { title: "t", version: "1" }, paths: { "/a": { get: { responses: {} } } } }

const failure = (path: readonly (string | number)[]) => (): never => {
  throw new FunctionFailure('Function "fn" threw an exception: boom', path)
}

describe("hosted function failures", () => {
  it("report the function's own message at its lint target, and at the root outside the walk", () => {
    const sink = runRules(
      [
        defineRule({ id: "v", severity: "warn", kinds: ["Operation"], visit: failure(["paths", "/a", "get", "x"]) }),
        defineRule({ id: "c", severity: "warn", kinds: ["Api"], create: failure(["info"]) }),
        defineRule({ id: "o", severity: "warn", kinds: ["Operation"], visit: () => JSON.parse("{") }),
      ],
      doc,
    )
    expect(results(sink)).toEqual([
      'c  Rule "c": Function "fn" threw an exception: boom',
      'v /paths/~1a/get/x Rule "v": Function "fn" threw an exception: boom',
      expect.stringMatching(/^o \/paths\/~1a\/get Rule "o": Function "visit" threw an exception: /),
    ])
  })
})
