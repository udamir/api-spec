import { describe, expect, it } from "vite-plus/test"
import { lintWith } from "../../support/lint-with.ts"
import { schemaValid } from "../../../../src/native/graphql/validity/schema-valid.ts"
import { largeSchema } from "../support.ts"

describe("validity rules on a large schema", () => {
  it("report nothing on a large, deeply wrapped valid schema", async () => {
    expect(await lintWith(schemaValid, largeSchema(400, 60))).toEqual([])
  })
})
