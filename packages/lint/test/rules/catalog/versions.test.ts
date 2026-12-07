import type { Format } from "../../../src/core/index.ts"
import {
  aas2,
  aas2_6,
  aas3_1,
  arazzo1_0,
  oas2,
  oas3,
  oas3_0,
  oas3_1,
  oas3_2,
  protoapi,
} from "../../../src/model/index.ts"
import { describe, expect, it } from "vite-plus/test"
import { formatVersions, orderVersions, restrictFormats, versionFormats } from "../../../src/rules/catalog/versions.ts"

describe("versions", () => {
  it("maps formats to versions and back", () => {
    expect(formatVersions([oas3, oas2, aas2_6, aas3_1, arazzo1_0, protoapi])).toEqual([
      "oas2",
      "oas3_0",
      "oas3_1",
      "oas3_2",
      "async2",
      "async3",
      "arazzo1",
      "proto",
    ])
    expect(versionFormats(["oas3_2", "oas2", "oas3_0", "oas3_1"])).toEqual([oas2, oas3])
    expect(versionFormats(["oas3_1", "async2"])).toEqual([oas3_1, aas2])
    expect(orderVersions(["proto", "oas2", "oas2"])).toEqual(["oas2", "proto"])
  })

  it("restricts formats to versions, keeping the list when nothing changes", () => {
    const formats = [oas2, oas3]
    expect(restrictFormats(formats, ["oas2", "oas3_0", "oas3_1", "oas3_2"])).toBe(formats)
    expect(restrictFormats(formats, ["oas3_0", "oas3_2"])).toEqual([oas3_0, oas3_2])
    const other = Object.assign(() => true, { displayName: "other" }) satisfies Format
    expect(restrictFormats([other, oas3_0, oas3_0], ["oas2"])).toEqual([other])
    expect(formatVersions([other])).toEqual([])
  })
})
