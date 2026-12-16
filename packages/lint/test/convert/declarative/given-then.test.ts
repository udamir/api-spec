/* oxlint-disable unicorn/no-thenable -- rule definitions have a `then` member */
import { describe, expect, it } from "vite-plus/test"
import { convertGivenThen, type RulesetScope } from "../../../src/convert/declarative/given-then.ts"

const NO_SCOPE: RulesetScope = { aliases: {}, formats: undefined }

const fails = (rule: Readonly<Record<string, unknown>>, scope: RulesetScope = NO_SCOPE) => {
  const converted = convertGivenThen("x", rule, scope)
  return "failure" in converted ? converted : undefined
}

describe("convertGivenThen", () => {
  it("converts a rule with its members", () => {
    const converted = convertGivenThen(
      "summary",
      {
        description: "Operations have a summary",
        message: "{{property}} is missing {{custom}}",
        severity: 0,
        formats: ["oas3", "oas2"],
        documentationUrl: "https://example.com/r",
        given: ["$.paths[*][get,put]", "$.paths[*].post"],
        then: { field: "summary", function: "truthy" },
      },
      NO_SCOPE,
    )
    expect(converted).toEqual({
      rules: [
        [
          "summary",
          {
            description: "Operations have a summary",
            message: "{property} is missing",
            severity: "error",
            formats: ["oas3_0", "oas3_1", "oas3_2", "oas2"],
            follow: "resolved",
            paths: { openapi: { "/paths/*/{get,put}": {}, "/paths/*/post": {} } },
            then: { field: "summary", truthy: true },
            documentationUrl: "https://example.com/r",
          },
        ],
      ],
      issues: [{ reason: "unsupported-message", note: "the placeholders custom" }],
    })
  })

  it("expands aliases, keeps the written tree, and runs on every API type without formats", () => {
    const scope: RulesetScope = { aliases: { Ops: ["#Paths[get,put]"], Paths: "$.paths[*]" }, formats: undefined }
    const converted = convertGivenThen(
      "r",
      {
        given: "#Ops",
        resolved: false,
        then: [
          { field: "a", function: "defined" },
          { field: "b", function: "defined" },
        ],
      },
      scope,
    )
    expect(converted).toMatchObject({
      rules: [
        [
          "r",
          {
            severity: "warn",
            paths: {
              arazzo: { "/paths/*/{get,put}": {} },
              asyncapi: { "/paths/*/{get,put}": {} },
              openapi: { "/paths/*/{get,put}": {} },
            },
            then: [
              { field: "a", defined: true },
              { field: "b", defined: true },
            ],
          },
        ],
      ],
    })
    expect(JSON.stringify(converted)).not.toContain("follow")
  })

  it("gives a scoped alias one rule per group of formats", () => {
    const scope: RulesetScope = {
      aliases: {
        Info: {
          targets: [
            { formats: ["oas2"], given: ["$.info"] },
            { formats: ["oas3", "arazzo1_0"], given: "$.info" },
          ],
        },
      },
      formats: ["oas3"],
    }
    const converted = convertGivenThen("info", { given: "#Info.title", then: { function: "truthy" } }, scope)
    expect(converted).toMatchObject({
      rules: [
        ["info-oas2", { formats: ["oas2"], paths: { openapi: { "/info/title": {} } } }],
        [
          "info-oas3-arazzo1_0",
          {
            formats: ["oas3_0", "oas3_1", "oas3_2", "arazzo1"],
            paths: { arazzo: { "/info/title": {} }, openapi: { "/info/title": {} } },
          },
        ],
      ],
    })
  })

  it("puts filters in `when`, steps below the target and keys", () => {
    expect(
      convertGivenThen(
        "f",
        { given: "$.paths[*][?(@.deprecated)]", then: { function: "falsy", field: "x" } },
        NO_SCOPE,
      ),
    ).toMatchObject({
      rules: [["f", { paths: { openapi: { "/paths/*/*": { when: [{ field: "deprecated", truthy: true }] } } } }]],
    })
    expect(
      convertGivenThen(
        "u",
        { given: "$.components.schemas", then: { function: "unreferencedReusableObject" } },
        NO_SCOPE,
      ),
    ).toMatchObject({
      rules: [["u", { paths: { openapi: { "/components/schemas/*": {} } }, then: { references: "used" } }]],
    })
    expect(
      convertGivenThen("u", { given: "$", then: { function: "unreferencedReusableObject" } }, NO_SCOPE),
    ).toMatchObject({
      rules: [["u", { paths: { openapi: { "/*": {} } } }]],
    })
    expect(
      convertGivenThen(
        "k",
        { given: "$.paths[*]~", then: { function: "pattern", functionOptions: { match: "^/" } } },
        NO_SCOPE,
      ),
    ).toMatchObject({
      rules: [["k", { then: { field: "@key", pattern: "^/" } }]],
    })
  })

  it("reports what converts approximately, once", () => {
    const scope: RulesetScope = {
      aliases: {
        A: {
          targets: [
            { formats: ["oas2", "x"], given: "$.a" },
            { formats: ["oas3", "x"], given: "$.b" },
          ],
        },
      },
      formats: undefined,
    }
    expect(
      convertGivenThen("r", { given: "#A", message: "{{property}}", then: { function: "truthy" } }, scope),
    ).toMatchObject({
      rules: [
        ["r-oas2-x", { message: "{property}" }],
        ["r-oas3-x", {}],
      ],
      issues: [{ reason: "unsupported-option", note: "the formats x" }],
    })
    const converted = convertGivenThen(
      "r",
      { given: ["$.a", "$.b"], severity: "fatal", formats: ["oas3", "json-schema"], then: { function: "truthy" } },
      NO_SCOPE,
    )
    expect(converted).toMatchObject({
      rules: [["r", { severity: "warn" }]],
      issues: [
        { reason: "unsupported-option", note: "the formats json-schema" },
        { reason: "unsupported-option", note: `the severity "fatal"` },
      ],
    })
    expect(
      convertGivenThen("r", { given: "$.a", severity: { level: 1 }, then: { function: "truthy" } }, NO_SCOPE),
    ).toMatchObject({
      issues: [{ note: `the severity {"level":1}` }],
    })
  })

  it("stands for a catalog rule", () => {
    expect(convertGivenThen("e", { given: "$..enum^", then: { function: "typedEnum" } }, NO_SCOPE)).toMatchObject({
      catalog: "schema-enum-matches-type",
    })
    expect(
      convertGivenThen("e", { given: "$.a", then: [{ function: "typedEnum" }, { function: "truthy" }] }, NO_SCOPE),
    ).toMatchObject({ failure: "unsupported-option" })
  })

  it("fails with the reason", () => {
    expect(fails({ then: { function: "truthy" } })).toMatchObject({
      failure: "unsupported-path",
      note: "a rule without given",
    })
    expect(fails({ given: [], then: { function: "truthy" } })).toMatchObject({ failure: "unsupported-path" })
    expect(fails({ given: "#Nope", then: { function: "truthy" } })).toMatchObject({ note: `the unknown alias "#Nope"` })
    expect(
      fails({ given: "#A", then: { function: "truthy" } }, { aliases: { A: "#A" }, formats: undefined }),
    ).toMatchObject({
      note: `the alias "#A" refers to itself`,
    })
    expect(
      fails({ given: "#A", then: { function: "truthy" } }, { aliases: { A: ["#B"], B: "#Nope" }, formats: undefined }),
    ).toMatchObject({
      note: `the unknown alias "#Nope"`,
    })
    expect(
      fails({ given: "#A", then: { function: "truthy" } }, { aliases: { A: {} }, formats: undefined }),
    ).toMatchObject({
      note: "an alias without targets",
    })
    expect(
      fails(
        { given: "#A", then: { function: "truthy" } },
        { aliases: { A: { targets: [{ given: "$" }] } }, formats: undefined },
      ),
    ).toMatchObject({
      note: "an alias target without given or formats",
    })
    expect(
      fails(
        { given: "#A", then: { function: "truthy" } },
        { aliases: { A: { targets: [{ given: "#Nope", formats: ["oas3"] }] } }, formats: undefined },
      ),
    ).toMatchObject({ note: `the unknown alias "#Nope"` })
    expect(
      fails({ given: "#A", then: { function: "truthy" } }, { aliases: { A: { targets: ["$"] } }, formats: undefined }),
    ).toMatchObject({ note: "an alias target without given or formats" })
    expect(fails({ given: ["$.a~", "$.b"], then: { function: "truthy" } })).toMatchObject({
      note: `"~" in some targets only`,
    })
    expect(fails({ given: "$.a", then: { function: "custom" } })).toMatchObject({ failure: "custom-function" })
    expect(
      fails({ given: "$.a", then: [{ function: "unreferencedReusableObject" }, { function: "truthy" }] }),
    ).toMatchObject({ note: "then items that check different places" })
    expect(fails({ given: "$.a", formats: ["json-schema"], then: { function: "truthy" } })).toMatchObject({
      failure: "unsupported-option",
      note: "no format with a native counterpart",
    })
    expect(fails({ given: "$.a^", then: { function: "truthy" } })).toMatchObject({ failure: "unsupported-path" })
    expect(fails({ given: ["$.a[?(@.x)]", "$.a[?(@.y)]"], then: { function: "truthy" } })).toMatchObject({
      note: `two targets of "/a/*" with different filters`,
    })
  })
})
