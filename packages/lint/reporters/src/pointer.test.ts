import { describe, expect, it } from "vite-plus/test"

import type { JsonPath } from "@api-spec/lint-core"

import { formatterRequire } from "../test/oracle.ts"
import { escapedPointer } from "./pointer.ts"

const runtime = formatterRequire("@stoplight/spectral-runtime") as {
  printPath: (path: JsonPath, style: string) => string
}

describe("escapedPointer", () => {
  it("matches Spectral's printPath(EscapedPointer)", () => {
    const paths: JsonPath[] = [
      [],
      ["info"],
      ["paths", "/pets/{id}", "get", "responses", "200"],
      ["a~b", "c/d", "~1x", "~0y", "~01", "", " "],
      [0, 12, "1.5", -1],
      ["%41", "a b", "é", "\u{1F600}", "–dash", "#", "?", "&", "+", ",", ";", "=", "@", "$", "BCDY", "12345678"],
      ["lone \uD800", "!~*'()", "-_.", "\u0000\u001F\u007F"],
    ]
    for (const path of paths)
      expect(escapedPointer(path), JSON.stringify(path)).toBe(runtime.printPath(path, "escapedPointer"))
  })
})
