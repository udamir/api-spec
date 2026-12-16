import { describe, expect, it } from "vite-plus/test"
import type { NodeView } from "../../../../src/core/index.ts"
import { valueNames, valuePrefix } from "../../../../src/native/protobuf/enums/prefix.ts"

describe("enum prefix", () => {
  it("is the enum name in UPPER_SNAKE_CASE", () => {
    expect(valuePrefix("PetKind")).toBe("PET_KIND")
    expect(valuePrefix("HTTPStatus")).toBe("HTTP_STATUS")
    expect(valuePrefix("Size2")).toBe("SIZE2")
  })

  it("lists value names in declaration order, none for an enum without values", () => {
    expect(valueNames({ value: { values: { B_X: {}, A_X: {} } } } as unknown as NodeView)).toEqual(["B_X", "A_X"])
    expect(valueNames({ value: {} } as unknown as NodeView)).toEqual([])
  })
})
