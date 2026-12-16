import { describe, expect, it } from "vite-plus/test"
import { outputNameValid } from "../../../../src/native/arazzo/workflows/output-name-valid.ts"
import { expectExamples } from "../../support/lint-with.ts"
import { flow, large, lines } from "../support.ts"

describe("output-name-valid", () => {
  it("behaves as its examples say", async () => {
    await expectExamples(outputNameValid)
  })

  it("checks workflow and step outputs of both versions", async () => {
    for (const version of ["1.0.1", "1.1.0"])
      expect(
        await lines(
          outputNameValid,
          flow(
            [{ stepId: "s", operationId: "o", outputs: { "a/b": "$url" } }],
            { outputs: { é: "$url", ok: "$url" } },
            version,
          ),
        ),
      ).toEqual([
        'workflows.0.outputs.é Output name "é" does not match "^[a-zA-Z0-9._-]+$"',
        'workflows.0.steps.0.outputs.a/b Output name "a/b" does not match "^[a-zA-Z0-9._-]+$"',
      ])
    expect(await lines(outputNameValid, large())).toEqual([])
  })
})
