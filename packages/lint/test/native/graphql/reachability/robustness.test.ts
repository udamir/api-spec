import { describe, expect, it } from "vite-plus/test"
import { lintWith } from "../../support/lint-with.ts"
import { idFieldPresent } from "../../../../src/native/graphql/reachability/id-field-present.ts"
import { typeReachable } from "../../../../src/native/graphql/reachability/type-reachable.ts"
import { largeSchema } from "../support.ts"

describe("reachability rules on a large schema", () => {
  it("report nothing on a large, deeply wrapped valid schema", async () => {
    const text = largeSchema(400, 60)
    for (const rule of [idFieldPresent, typeReachable]) expect(await lintWith(rule, text)).toEqual([])
  })
})
