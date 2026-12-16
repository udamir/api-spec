import { describe, expect, it } from "vite-plus/test"
import { CASING_NAMES, casingsOf, isCasing, toCasing, words } from "../../../../src/native/shared/naming/index.ts"

describe("case styles", () => {
  it("check names against each style", () => {
    expect(casingsOf("id")).toEqual(["flat", "camel", "kebab", "snake"])
    expect(casingsOf("petStore")).toEqual(["camel"])
    expect(casingsOf("getHTTPStatus")).toEqual(["camel"])
    expect(casingsOf("PetStore")).toEqual(["pascal"])
    expect(casingsOf("HTTP")).toEqual(["pascal", "upper-kebab", "upper-snake"])
    expect(casingsOf("pet-store-v2")).toEqual(["kebab"])
    expect(casingsOf("pet_store")).toEqual(["snake"])
    expect(casingsOf("PET-STORE")).toEqual(["upper-kebab"])
    expect(casingsOf("PET_STORE")).toEqual(["upper-snake"])
    for (const name of ["", "-a", "a-", "a--b", "_a", "2fa", "pét", "a b"]) expect(casingsOf(name)).toEqual([])
  })

  it("allow digits unless told not to", () => {
    expect(isCasing("v2", "flat")).toBe(true)
    expect(isCasing("v2", "flat", { digits: false })).toBe(false)
    expect(isCasing("api-2", "kebab")).toBe(true)
    expect(isCasing("api-2", "kebab", { digits: false })).toBe(false)
    expect(isCasing("pet-store", "kebab", { digits: false })).toBe(true)
  })

  it("name the styles for messages", () => {
    expect(Object.values(CASING_NAMES)).toEqual([
      "flatcase",
      "camelCase",
      "PascalCase",
      "kebab-case",
      "snake_case",
      "UPPER-KEBAB-CASE",
      "UPPER_SNAKE_CASE",
    ])
  })
})

describe("conversion", () => {
  it("splits names into words", () => {
    expect(words("petStore")).toEqual(["pet", "Store"])
    expect(words("HTTPStatus")).toEqual(["HTTP", "Status"])
    expect(words("HTTP2Server")).toEqual(["HTTP2", "Server"])
    expect(words("pet_store-v1 id")).toEqual(["pet", "store", "v1", "id"])
    expect(words("2fa")).toEqual(["2", "fa"])
    expect(words("--")).toEqual([])
  })

  it("converts names to each style", () => {
    const name = "getHTTPStatus_v2"
    expect(toCasing(name, "flat")).toBe("gethttpstatusv2")
    expect(toCasing(name, "camel")).toBe("getHttpStatusV2")
    expect(toCasing(name, "pascal")).toBe("GetHttpStatusV2")
    expect(toCasing(name, "kebab")).toBe("get-http-status-v2")
    expect(toCasing(name, "snake")).toBe("get_http_status_v2")
    expect(toCasing(name, "upper-kebab")).toBe("GET-HTTP-STATUS-V2")
    expect(toCasing(name, "upper-snake")).toBe("GET_HTTP_STATUS_V2")
    expect(toCasing("--", "camel")).toBe("")
  })
})
