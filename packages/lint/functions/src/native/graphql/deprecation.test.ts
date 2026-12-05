import { afterEach, describe, expect, it, vi } from "vite-plus/test"
import { lintGraphql } from "../../../test/graphql.ts"

const SDL = `directive @deprecated(reason: String, deletionDate: String, removeAt: Int) on FIELD_DEFINITION | ENUM_VALUE | ARGUMENT_DEFINITION | OBJECT
type Query {
  a: Int @deprecated
  b: Int @deprecated(reason: "")
  c: Int @deprecated(reason: "old", deletionDate: "31/12/2020")
  d: Int @deprecated(reason: "old", deletionDate: "1/1/2020")
  e: Int @deprecated(reason: "old", deletionDate: "31/02/2020")
  f: Int @deprecated(reason: "old", deletionDate: "31/12/2999")
  g(x: Int @deprecated(reason: "x", removeAt: 5)): Int @deprecated(reason: 1, deletionDate: ["31/12/2020"])
  h: Int @deprecated(reason: "old", deletionDate: "40/40/2020")
}
enum E { A @deprecated(reason: null) }
type O @deprecated { x: Int }
extend scalar S @deprecated(reason: 1.5, deletionDate: { at: 1 })
scalar S
`

describe("deprecation rules", () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it("require-deprecation-reason: a missing, empty or blank reason", async () => {
    expect(await lintGraphql("require-deprecation-reason", SDL)).toMatchSnapshot()
    expect(await lintGraphql("require-deprecation-reason", SDL, {}, "native")).toMatchSnapshot()
  })

  it("require-deprecation-date: missing, malformed, invalid and past dates", async () => {
    vi.useFakeTimers({ now: Date.parse("2026-12-05"), toFake: ["Date"] })
    expect(await lintGraphql("require-deprecation-date", SDL)).toMatchSnapshot()
    expect(await lintGraphql("require-deprecation-date", SDL, { argumentName: "removeAt" }, "native")).toMatchSnapshot()
    expect(await lintGraphql("require-deprecation-date", SDL, { argumentName: "" })).toHaveLength(11)
    await expect(lintGraphql("require-deprecation-date", SDL, { argumentName: 1 })).rejects.toThrow(
      '"argumentName" must be a string',
    )
  })
})
