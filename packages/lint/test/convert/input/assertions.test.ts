import { join } from "node:path"
import { describe, expect, it } from "vite-plus/test"
import { convertAssertions } from "../../../src/convert/input/assertions.ts"
import type { ConvertContext } from "../../../src/convert/settings/context.ts"
import { Draft } from "../../../src/convert/settings/draft.ts"
import { CWD, testContext } from "../support.ts"

const run = async (data: unknown, context: ConvertContext = testContext()) => {
  const draft = new Draft("redocly.yaml", "redocly")
  await convertAssertions({ context, draft }, join(CWD, "redocly.yaml"), data)
  return draft
}

const outcomes = (draft: Draft) => draft.entries.map((entry) => [entry.id, entry.outcome, entry.reason])

describe("convertAssertions", () => {
  it("extends the default preset without extends, and reads extended files once", async () => {
    expect((await run({})).selections).toMatchObject([{ base: "recommended" }])
    const context = testContext({
      "base.yaml": "extends: [minimal, ./redocly.yaml, ./more.yaml]\nrules:\n  info-license: error",
      "more.yaml": "rules: {}",
    })
    const draft = await run({ extends: ["./base.yaml", "https://example.com/r.yaml", 1] }, context)
    expect(draft.selections).toMatchObject([{ base: "spec" }])
    expect(draft.settings.get("info-license")).toEqual({ severity: "error" })
    expect(outcomes(draft).at(-1)).toEqual(["https://example.com/r.yaml", "unconvertible", "remote-extends"])
  })

  it("converts settings, configurable rules and plugin rules", async () => {
    const draft = await run({
      extends: [],
      rules: {
        "operation-summary": "warn",
        "tag-description": { severity: "warn", min: 2 },
        "info-license": { minimum: 1 },
        "no-ambiguous-paths": "error",
        "rule/op-camel": {
          subject: { type: "Operation", property: "operationId" },
          assertions: { casing: "camelCase" },
        },
        "rule/close": { subject: { type: "Info" }, assertions: { defined: true }, suggest: [] },
        "rule/broken": { subject: { type: "Nope" }, assertions: { defined: true } },
        "rule/text": "x",
        "plugin/rule": "error",
        "bad-severity": "fatal",
        "number-severity": 2,
      },
    })
    expect(draft.settings.get("operation-summary")).toEqual({ severity: "warn" })
    expect(draft.settings.get("tag-description")).toEqual({ severity: "warn", options: { minimum: 2 } })
    expect(draft.settings.get("info-license")).toEqual({ severity: "error" })
    expect(draft.rules.get("op-camel")).toMatchObject({ on: ["oas:Operation", "asyncapi:Operation"] })
    expect(outcomes(draft)).toEqual([
      ["operation-summary", "catalog", undefined],
      ["tag-description", "catalog", undefined],
      ["info-license", "approximate", "unsupported-option"],
      ["no-ambiguous-paths", "unconvertible", "no-native-equivalent"],
      ["rule/op-camel", "declarative", undefined],
      ["rule/close", "approximate", "unsupported-option"],
      ["rule/broken", "unconvertible", "unsupported-path"],
      ["rule/text", "unconvertible", "unsupported-option"],
      ["plugin/rule", "unconvertible", "custom-function"],
      ["bad-severity", "unconvertible", "unsupported-option"],
      ["number-severity", "unconvertible", "unsupported-option"],
    ])
  })

  it("converts the rules of version sections", async () => {
    const draft = await run({
      extends: [],
      oas3_1: {
        rules: {
          "operation-summary": "error",
          "no-ambiguous-paths": "warn",
          "rule/x": { subject: { type: "Operation" }, assertions: { defined: true } },
        },
      },
      async3: { rules: { "rule/y": { subject: { type: "Operation" }, assertions: { defined: true } } } },
      oas2: "x",
    })
    expect(draft.rules.get("x-oas3_1")).toMatchObject({ on: "oas:Operation", formats: ["oas3_1"] })
    expect(draft.rules.get("y-async3")).toMatchObject({ on: "asyncapi:Operation", formats: ["async3"] })
    expect(draft.entries.map((entry) => [entry.id, entry.outcome, entry.note])).toEqual([
      ["oas3_1/operation-summary", "approximate", "set for oas3_1 only, applied to every version"],
      ["oas3_1/no-ambiguous-paths", "unconvertible", undefined],
      ["oas3_1/rule/x", "declarative", undefined],
      ["async3/rule/y", "declarative", undefined],
    ])
  })

  it("converts the APIs with their built-in rule settings", async () => {
    const draft = await run({
      extends: [],
      apis: {
        main: {
          root: "openapi.yaml",
          rules: { "operation-summary": "off", "no-ambiguous-paths": "off", "rule/x": {}, bad: "fatal" },
        },
        bare: { root: "other.yaml" },
        broken: { rules: {} },
        text: "x",
      },
    })
    expect(draft.apis).toEqual([
      { name: "main", entry: "openapi.yaml", rules: { "operation-summary": "off" } },
      { name: "bare", entry: "other.yaml" },
    ])
    expect(outcomes(draft)).toEqual([
      ["no-ambiguous-paths (api main)", "unconvertible", "no-native-equivalent"],
      ["rule/x (api main)", "unconvertible", "unsupported-option"],
      ["bad (api main)", "unconvertible", "unsupported-option"],
    ])
    expect((await run({ extends: [], apis: [] })).apis).toEqual([])
  })

  it("reports a configuration that is not an object", async () => {
    expect(outcomes(await run("x"))).toEqual([[join(CWD, "redocly.yaml"), "unconvertible", "unsupported-option"]])
  })
})
