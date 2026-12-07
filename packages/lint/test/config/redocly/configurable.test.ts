// Redocly's configurable rules compiled per id and definition: versions configured alike share one IR rule, a
// different definition of one id gets `rule/x#2`, Arazzo is left out, plugin functions are taken in the order rules
// name them, rejected definitions keep Redocly's message.

import { describe, expect, it } from "vite-plus/test"
import type { ConfigurableRule } from "../../../src/config/redocly/cells.ts"
import { compileConfigurable, customAssertions } from "../../../src/config/redocly/configurable.ts"
import type { RedoclyPlugin } from "../../../src/config/redocly/plugins.ts"

const rule = (
  id: string,
  version: ConfigurableRule["version"],
  definition: Record<string, unknown>,
): ConfigurableRule => ({
  id,
  version,
  definition,
})

const INFO = { subject: { type: "Info", property: "title" }, assertions: { defined: true } }

const plugin: RedoclyPlugin = {
  id: "p",
  file: "/p.js",
  assertions: { fn: () => [], notFn: 1 },
  configs: {},
  rules: new Set(),
  preprocessors: new Set(),
  decorators: new Set(),
  typeExtension: false,
}

const where = (item: unknown) => [rule("rule/a", "oas3_1", { ...INFO, where: [item] })]

describe("configurable rules", () => {
  it("compile one rule per id and definition, limited to its versions", () => {
    const compiled = compileConfigurable(
      [
        rule("rule/a", "oas3_0", INFO),
        rule("rule/a", "oas3_1", INFO),
        rule("rule/a", "oas2", { ...INFO, severity: "warn" }),
        rule("rule/a", "arazzo1", INFO),
        rule("rule/off", "oas3_1", { ...INFO, severity: "off" }),
        rule("rule/unknown", "oas3_1", { subject: { type: "Workflow" }, assertions: { defined: true } }),
      ],
      [],
    )
    expect(Object.keys(compiled.rules)).toEqual(["rule/a", "rule/a#2"])
    expect(compiled.rules["rule/a#2"]).toMatchObject({ code: "rule/a", severity: 1 })
    // OpenAPI 3.0, 3.1, 2.0 and Arazzo 1.x (Arazzo's node types are the model's since C9)
    expect(compiled.formats).toHaveLength(4)
    expect(compiled.notes).toEqual([
      'rule/unknown: subject type "Workflow" has no node in the linted formats: the rule reports nothing',
    ])
  })

  it("take plugin functions in the order rules name them", () => {
    const list = [
      rule("rule/a", "oas3_1", {
        ...INFO,
        assertions: { "p/fn": true, "p/notFn": true, "q/x": true },
        where: [1, { assertions: 2 }, { subject: { type: "Info" }, assertions: { "p/fn": true } }],
      }),
    ]
    expect([...customAssertions(list, [plugin]).keys()]).toEqual(["p/fn"])
  })

  it("keep Redocly's message for a definition it rejects", () => {
    expect(() => compileConfigurable(where(1), [])).toThrow("rule/a -> where -> [0]: 'type' (String) is required")
    expect(() => compileConfigurable(where({ subject: { type: "Info" } }), [])).toThrow(
      "rule/a -> where -> [0]: 'assertions' (Object) is required",
    )
  })
})
