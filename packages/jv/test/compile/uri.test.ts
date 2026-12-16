import { createRequire } from "node:module"
import { describe, expect, it } from "vite-plus/test"
import { normalizeId, resolveUri, splitFragment } from "../../src/compile/uri.ts"

const require = createRequire(import.meta.url)
const resolve = require("ajv/dist/compile/resolve") as {
  normalizeId: (id: string | undefined) => string
  resolveUrl: (resolver: unknown, base: string, id: string) => string
}
const fastUri = (require("ajv/dist/runtime/uri") as { default: unknown }).default

/** Ajv's `resolveUrl` with its default resolver (fast-uri). */
const ajvResolve = (base: string, ref: string): string => resolve.resolveUrl(fastUri, base, ref)

describe("normalizeId", () => {
  it("drops a trailing # or #/ as Ajv does", () => {
    const ids = ["", "#", "#/", "a.json#", "a.json#/", "a.json#/b", "a.json#/b/", "a#b#", "http://x.io/s#"]
    for (const id of ids) expect(normalizeId(id)).toBe(resolve.normalizeId(id))
    expect(normalizeId("http://x.io/s#/")).toBe("http://x.io/s")
    expect(normalizeId("a.json#/b/")).toBe("a.json#/b/")
  })
})

describe("resolveUri", () => {
  it("resolves against absolute bases as Ajv does", () => {
    const cases: readonly (readonly [string, string, string])[] = [
      ["http://x.com/a/b.json", "#/definitions/a", "http://x.com/a/b.json#/definitions/a"],
      ["http://x.com/a/b.json", "c.json#/d", "http://x.com/a/c.json#/d"],
      ["http://x.com/a/b.json", "../c.json", "http://x.com/c.json"],
      ["http://x.com/a/b.json", "/c.json", "http://x.com/c.json"],
      ["http://x.com/a/b.json", "//y.org/p", "http://y.org/p"],
      ["http://x.com/a/b.json", "c.json#", "http://x.com/a/c.json"],
      ["http://x.com/a#f", "#g", "http://x.com/a#g"],
      ["https://x.com/root.json", "item.json", "https://x.com/item.json"],
      ["urn:x:y", "#/a", "urn:x:y#/a"],
      ["tag:x,2020:a", "#g", "tag:x,2020:a#g"],
      ["http://x.com/a/b.json", "HTTP://Y.COM/a/../b", "http://y.com/b"],
    ]
    for (const [base, ref, expected] of cases) {
      expect(resolveUri(base, ref)).toBe(expected)
      expect(resolveUri(base, ref)).toBe(ajvResolve(base, ref))
    }
  })

  it("normalizes absolute references without a base as Ajv does", () => {
    const cases: readonly (readonly [string, string])[] = [
      ["http://x.com/a/../b", "http://x.com/b"],
      ["HTTP://X.COM/a", "http://x.com/a"],
      ["urn:uuid:ABC", "urn:uuid:ABC"],
      ["https://json-schema.org/draft/2020-12/schema", "https://json-schema.org/draft/2020-12/schema"],
      ["http://json-schema.org/draft-07/schema#", "http://json-schema.org/draft-07/schema"],
      ["c.json#/x", "c.json#/x"],
      ["#/x", "#/x"],
      ["#", ""],
    ]
    for (const [ref, expected] of cases) {
      expect(resolveUri("", ref)).toBe(expected)
      expect(resolveUri("", ref)).toBe(ajvResolve("", ref))
    }
  })

  it("resolves against relative bases by their directory, as Ajv does", () => {
    const cases: readonly (readonly [string, string, string])[] = [
      ["b.json", "c.json", "c.json"],
      ["a/b.json", "c.json", "a/c.json"],
      ["a/b.json#f", "c.json", "a/c.json"],
      ["a/b.json", "#/x", "a/b.json#/x"],
      ["a/b.json#f", "#g", "a/b.json#g"],
      ["#/a", "#/b", "#/b"],
      ["a/b.json", "http://x.com/c", "http://x.com/c"],
    ]
    for (const [base, ref, expected] of cases) {
      expect(resolveUri(base, ref)).toBe(expected)
      expect(resolveUri(base, ref)).toBe(ajvResolve(base, ref))
    }
  })

  it("keeps the raw form of URIs that WHATWG URL rejects (Ajv's fast-uri throws on these)", () => {
    expect(() => ajvResolve("", "http://x.com:99999/")).toThrow("URI port is malformed.")
    expect(resolveUri("", "http://x.com:99999/")).toBe("http://x.com:99999/")
    expect(() => ajvResolve("http://ex ample.com/a/", "c.json")).toThrow("URI host is malformed.")
    expect(resolveUri("http://ex ample.com/a/", "c.json")).toBe("http://ex ample.com/a/c.json")
  })
})

describe("splitFragment", () => {
  it("splits at the first #, keeping the fragment encoded", () => {
    expect(splitFragment("a.json")).toEqual(["a.json", ""])
    expect(splitFragment("a.json#/b%20c")).toEqual(["a.json", "/b%20c"])
    expect(splitFragment("#")).toEqual(["", ""])
    expect(splitFragment("a#b#c")).toEqual(["a", "b#c"])
  })
})

describe("resolveUri with an empty reference", () => {
  it("resolves an empty reference to the base without fragment", () => {
    expect(resolveUri("a/b.json#x", "")).toBe("a/b.json")
  })
})
