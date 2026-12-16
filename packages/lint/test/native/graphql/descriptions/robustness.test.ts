import { describe, expect, it } from "vite-plus/test"
import { lintWith } from "../../support/lint-with.ts"
import { deprecationReasonPresent } from "../../../../src/native/graphql/descriptions/deprecation-reason-present.ts"
import { descriptionPresent } from "../../../../src/native/graphql/descriptions/description-present.ts"
import { largeSchema } from "../support.ts"

describe("description rules on a large schema", () => {
  it("report nothing on a large, deeply wrapped valid schema", async () => {
    const text = largeSchema(400, 60)
    for (const rule of [deprecationReasonPresent, descriptionPresent]) expect(await lintWith(rule, text)).toEqual([])
  })
})
