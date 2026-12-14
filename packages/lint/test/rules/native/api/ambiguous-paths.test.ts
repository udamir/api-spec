// `no-ambiguous-paths`' check: the mask and literal-key index against Redocly's pairwise scan (the quadratic reference).

import fc from "fast-check"
import { describe, expect, it } from "vite-plus/test"
import { findAmbiguousPaths } from "../../../../src/rules/native/api/ambiguous-paths.ts"

const isVariable = (segment: string | undefined): boolean => /^{.+?}$/.test(segment ?? "")

/** Redocly 2.87.0's comparison of two keys: same segment and variable counts, equal literals where neither varies. */
const ambiguous = (a: string, b: string): boolean => {
  const [x, y] = [a.split("/"), b.split("/")]
  if (x.length !== y.length || x.filter(isVariable).length !== y.filter(isVariable).length) return false
  return x.every((segment, index) => isVariable(segment) || isVariable(y[index]) || segment === y[index])
}

/** Redocly's scan: each key against every key before it, the first match reported. */
const pairwise = (paths: readonly string[]): { path: string; earlier: string }[] =>
  paths.flatMap((path, index) => {
    const earlier = paths.slice(0, index).find((seen) => ambiguous(seen, path))
    return earlier === undefined ? [] : [{ path, earlier }]
  })

const SEGMENTS = ["a", "b", "users", "{id}", "{name}", "{x}", "{}", "{a}b", "v1", "~x", "", "q?x=1"]
const PATH = fc
  .array(fc.constantFrom(...SEGMENTS), { minLength: 1, maxLength: 4 })
  .map((segments) => `/${segments.join("/")}`)

describe("no-ambiguous-paths: the check", () => {
  it("reports the first earlier ambiguous key across variable positions", () => {
    const paths = ["/a/{id}", "/a/b", "/{x}/b", "/a/{y}", "/{p}/{q}", "/c/{z}", "/c/{w}", "/{p}/{r}"]
    expect(findAmbiguousPaths(paths)).toEqual([
      { path: "/{x}/b", earlier: "/a/{id}" },
      { path: "/a/{y}", earlier: "/a/{id}" },
      { path: "/c/{z}", earlier: "/{x}/b" },
      { path: "/c/{w}", earlier: "/{x}/b" },
      { path: "/{p}/{r}", earlier: "/{p}/{q}" },
    ])
    // the earliest key wins across masks, whichever mask was seen first
    expect(findAmbiguousPaths(["/x/{b}/c", "/{a}/y/c", "/{d}/y/c", "/q/{e}/c"])).toEqual([
      { path: "/{a}/y/c", earlier: "/x/{b}/c" },
      { path: "/{d}/y/c", earlier: "/x/{b}/c" },
      { path: "/q/{e}/c", earlier: "/{a}/y/c" },
    ])
    expect(findAmbiguousPaths(["/a/b", "/a/c", ""])).toEqual([])
  })

  it("equals Redocly's pairwise scan on random keys", () => {
    fc.assert(
      fc.property(fc.uniqueArray(PATH, { maxLength: 40 }), (paths) => {
        expect(findAmbiguousPaths(paths)).toEqual(pairwise(paths))
      }),
      { numRuns: 1000 },
    )
  })
})
