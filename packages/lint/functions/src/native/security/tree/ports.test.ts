import { describe, expect, it } from "vite-plus/test"
import { oas3 } from "../../../../test/native-meta-support.ts"
import {
  defineErrorResponses500,
  noAdditionalProperties,
  rateLimitResponses429,
  run,
  runPorts,
} from "../../../../test/security-tree.ts"

const responses = () => ({ responses: { "200": { description: "x" } } })

describe("tree ports", () => {
  it("compute an operation's responses once per visit, for each operation", () => {
    const doc = oas3({ paths: { "/a": { get: responses(), put: responses() }, "/b": { get: responses() } } })
    expect(run(rateLimitResponses429, doc)).toEqual([
      '/paths/~1a/get/responses Operation "get /a" has no "429" response',
      '/paths/~1a/put/responses Operation "put /a" has no "429" response',
      '/paths/~1b/get/responses Operation "get /b" has no "429" response',
    ])
    expect(runPorts([rateLimitResponses429, defineErrorResponses500], doc)).toHaveLength(6)
  })

  it("exempt the schema of a composition keyword from requireFalse", () => {
    const schema = { type: "object", additionalProperties: false, not: { type: "object" } }
    const doc = oas3({
      paths: { "/a": { post: { requestBody: { content: { "a/b": { schema } } }, responses: {} } } },
    })
    expect(run(noAdditionalProperties, doc, { options: { requireFalse: true } })).toEqual([])
  })
})
