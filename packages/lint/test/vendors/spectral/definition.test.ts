/* oxlint-disable unicorn/no-thenable -- Spectral rules name their checks `then` */
// The definition of a JavaScript ruleset as data for the converter: presets, core functions and formats named by
// identity, other code opaque, cycles cut, failures named.

import { describe, expect, it } from "vite-plus/test"
import { rulesetDefinition } from "../../../src/vendors/index.ts"
import { fixture, installed, notFound } from "../support.ts"

const present = installed("@stoplight/spectral-core", "@stoplight/spectral-ruleset-bundler/with-loader")

describe.skipIf(!present)("rulesetDefinition", () => {
  it("cuts a cycle of the definition's values", async () => {
    expect(await rulesetDefinition(fixture("definition", "cycle.mjs"))).toEqual({
      rules: {
        "cycle-rule": {
          given: "$.info",
          then: { field: "title", function: "custom:own", functionOptions: { values: ["a"], self: "custom:cycle" } },
        },
      },
    })
  })

  it("names no core function or format when their packages cannot be found or loaded", async () => {
    const ruleset = fixture("..", "..", "convert", "fixtures", "read", "ruleset.mjs")
    const expected = {
      extends: [["spectral:oas", "recommended"], expect.anything()],
      formats: ["custom:oas2", "custom:isCustom"],
      rules: { "info-title": { then: { function: "custom:truthy" } } },
    }
    const unlocated = await rulesetDefinition(ruleset, { packageDirectory: () => Promise.resolve(undefined) })
    expect(unlocated).toMatchObject(expected)
    const unloaded = await rulesetDefinition(ruleset, {
      importPackage: (specifier) =>
        specifier.startsWith("file:") ? Promise.reject(new Error("not loaded")) : import(specifier),
    })
    expect(unloaded).toMatchObject(expected)
  })

  it("rejects a ruleset that does not load, and names the packages that are missing", async () => {
    await expect(rulesetDefinition(fixture("definition", "broken.mjs"))).rejects.toMatchObject({
      code: "ruleset-invalid",
      message: expect.stringContaining("broken.mjs cannot be loaded"),
    })
    await expect(
      rulesetDefinition(fixture("definition", "cycle.mjs"), {
        importPackage: (specifier) => Promise.reject(notFound(specifier)),
      }),
    ).rejects.toMatchObject({ code: "vendor-missing" })
  })
})
