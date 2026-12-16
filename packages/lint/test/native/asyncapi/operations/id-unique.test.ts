import { describe, expect, it } from "vite-plus/test"
import { operationIdUnique } from "../../../../src/native/asyncapi/operations/id-unique.ts"
import { expectExamples, lintWith } from "../../support/lint-with.ts"
import { doc2, doc3, large2 } from "../support.ts"

describe("operation-id-unique (AsyncAPI)", () => {
  it("behaves as its examples say", async () => {
    await expectExamples(operationIdUnique)
  })

  it("reports every later use at its operationId, naming the first channel, components included", async () => {
    const text = doc2(
      "channels:\n  a:\n    publish: { operationId: x }\n    subscribe: { operationId: x }\n  b: { $ref: '#/components/channels/c' }\n  d: {}\ncomponents:\n  channels:\n    c:\n      publish: { operationId: x }\n      subscribe: { operationId: 1 }\n",
    )
    expect(await lintWith(operationIdUnique, text)).toEqual([
      {
        code: "operation-id-unique",
        message: 'Operation ID "x" is not unique; also used in channel "a"',
        path: "channels.a.subscribe.operationId",
        severity: 0,
      },
      {
        code: "operation-id-unique",
        message: 'Operation ID "x" is not unique; also used in channel "a"',
        path: "components.channels.c.publish.operationId",
        severity: 0,
      },
    ])
  })

  it("does not run on 3.x documents and accepts large documents", async () => {
    expect(await lintWith(operationIdUnique, doc3("operations: {}\n"))).toEqual([])
    expect(await lintWith(operationIdUnique, large2())).toEqual([])
  })
})
