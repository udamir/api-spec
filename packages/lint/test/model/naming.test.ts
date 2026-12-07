import { describe, expect, it } from "vite-plus/test"
import { asciiLower, asciiUpper, casing, convert, isCasing, words } from "../../src/model/naming.ts"

describe("casing", () => {
  it.each([
    ["name", "flat"],
    ["pageSize", "camel"],
    ["page2Size", "camel"],
    ["PageSize", "pascal"],
    ["ID", "pascal"],
    ["page-size", "kebab"],
    ["page_size", "snake"],
    ["PAGE-SIZE", "cobol"],
    ["PAGE_SIZE", "macro"],
    ["ABC", "cobol"],
    ["Page_Size", undefined],
    ["", undefined],
    ["_page", undefined],
    ["naïve", undefined],
  ])("%s is %s", (name, expected) => {
    expect(casing(name)).toBe(expected)
  })

  it("checks one casing with Spectral's patterns", () => {
    expect(isCasing("pageSize", "camel")).toBe(true)
    expect(isCasing("name", "camel")).toBe(true)
    expect(isCasing("ABC", "macro")).toBe(true)
    expect(isCasing("page_size", "camel")).toBe(false)
  })
})

describe("convert", () => {
  it.each([
    ["page_size", "openapi", "pageSize"],
    ["page_size", "asyncapi", "pageSize"],
    ["page_size", "json-schema", "pageSize"],
    ["pageSize", "protoapi", "page_size"],
    ["HTTPServer", "protoapi", "http_server"],
    ["next_page_token", "unknown", "next_page_token"],
    ["page_size", "pascal", "PageSize"],
    ["pageSize", "kebab", "page-size"],
    ["pageSize", "macro", "PAGE_SIZE"],
    ["pageSize", "cobol", "PAGE-SIZE"],
    ["Page Size", "flat", "pagesize"],
    ["XMLHttpRequest", "camel", "xmlHttpRequest"],
    ["v1Beta2", "snake", "v1_beta2"],
    ["HTTP2Server", "snake", "http2_server"],
  ] as const)("%s to %s is %s", (name, to, expected) => {
    expect(convert(name, to)).toBe(expected)
  })

  it("is ASCII-only and locale-independent", () => {
    expect(asciiLower("TITLE İ")).toBe("title İ")
    expect(asciiUpper("title ı")).toBe("TITLE ı")
    expect(convert("idİnfo", "snake")).toBe("idİnfo")
    expect(convert("ıd_info", "camel")).toBe("ıdInfo")
    expect(words("__a--b  c")).toEqual(["a", "b", "c"])
    expect(words("")).toEqual([])
  })
})
