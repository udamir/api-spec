import { describe, expect, it } from "vite-plus/test"
import { componentVersion, packageVersion } from "../../../src/rules/buf/version.ts"

describe("packageVersion", () => {
  it.each([
    ["", undefined],
    ["foo", undefined],
    ["v1", undefined],
    ["foo.v1", "stable"],
    ["foo.v2", "stable"],
    ["foo.v+1", "stable"],
    ["foo.v0", undefined],
    ["foo.v99999999999", undefined],
    ["foo.vv1beta1", undefined],
    ["foo.v1beta1", "beta"],
    ["foo.v2beta0", undefined],
    ["foo.v0beta1", undefined],
    ["foo.v1alpha", "alpha"],
    ["foo.v1p1alpha1", "alpha"],
    ["foo.v1pxalpha1", undefined],
    ["foo.vxp1alpha1", undefined],
    ["foo.v1alphabeta1", undefined],
    ["foo.v1test", "test"],
    ["foo.v1testfoo", "test"],
    ["foo.vtest", undefined],
    ["foo.v", undefined],
    ["foo.x1", undefined],
    ["foo.v1x", undefined],
  ])("%s → %s", (pkg, expected) => expect(packageVersion(pkg)).toBe(expected))

  it("rejects a component with a dot", () => {
    expect(componentVersion("v1.v2")).toBeUndefined()
  })
})
