import { ALL_FORMATS, arazzo1, arazzo1_1 } from "../../../../src/model/index.ts"
import { describe, expect, it } from "vite-plus/test"
import { run, type RunOptions } from "../../native-c4c-support.ts"
import type { NativeRuleImplementation, NativeRuleRequest } from "../../../../src/rules/native/schema/implementation.ts"
import { arazzoCrossRules } from "../../../../src/rules/native/arazzo/cross.ts"
import { isRuntimeExpression } from "../../../../src/rules/native/arazzo/expressions.ts"
import { arazzoRules } from "../../../../src/rules/native/arazzo/registry.ts"
import { walkArazzo } from "../../../../src/rules/native/arazzo/walk.ts"

const FORMATS = [...ALL_FORMATS, arazzo1, arazzo1_1]
const REDOCLY: Partial<NativeRuleRequest> = { profile: "redocly", facets: [null] }

const rule = (id: string): NativeRuleImplementation => {
  const found = arazzoRules[id]
  if (found === undefined) throw new Error(id)
  return found
}

const lint = (id: string, data: unknown, request: Partial<NativeRuleRequest> = {}, options: RunOptions = {}) =>
  run(rule(id), data, request, { formats: FORMATS, ...options })

const doc = (workflows: unknown[], extra: Record<string, unknown> = {}, version = "1.0.1") => ({
  arazzo: version,
  info: { title: "t", version: "1" },
  sourceDescriptions: [{ name: "api", type: "openapi", url: "api.yaml" }],
  workflows,
  ...extra,
})

describe("options", () => {
  it("rejects unknown and non-boolean options", () => {
    expect(() => rule("workflowId-unique").create({ profile: "native", options: { x: 1 }, facets: [null] })).toThrow(
      '"workflowId-unique" options: "x" is not an option',
    )
    expect(() =>
      rule("workflow-dependsOn").create({ profile: "native", options: { cycles: 1 }, facets: [null] }),
    ).toThrow('"cycles" must be a boolean')
  })

  it("workflow-dependsOn reports cycles natively unless turned off", () => {
    const data = doc([
      { workflowId: "a", dependsOn: ["b"], steps: [{ stepId: "s", operationId: "o" }] },
      { workflowId: "b", dependsOn: ["a", "$sourceDescriptions.api.x"], steps: [{ stepId: "s", operationId: "o" }] },
    ])
    expect(lint("workflow-dependsOn", data)).toEqual([
      '/workflows/0/dependsOn/0 Workflow "a" depends on itself through "b"',
      '/workflows/1/dependsOn/0 Workflow "b" depends on itself through "a"',
    ])
    expect(lint("workflow-dependsOn", data, { options: { cycles: false } })).toEqual([])
    expect(lint("workflow-dependsOn", data, REDOCLY)).toEqual([])
  })
})

describe("spec-step-operationId-resolved with loaded source descriptions", () => {
  const openapi = {
    openapi: "3.1.0",
    paths: {
      "/a": { get: { operationId: "getA", callbacks: { cb: { "{$url}": { post: { operationId: "onEvent" } } } } } },
      "/b": { $ref: "#/components/pathItems/b" },
      "/c": { $ref: "#/components/pathItems/b" },
      "/d": { additionalOperations: { COPY: { operationId: "copyD" } } },
    },
    components: { pathItems: { b: { put: { $ref: "#/components/x/op" } } }, x: { op: { operationId: "putB" } } },
  }
  const other = { swagger: "2.0", paths: { "/a": { get: { operationId: "getA" } } } }
  const sources = [
    { name: "one", type: "openapi", url: "one.yaml" },
    { name: "two", type: "openapi", url: "two.yaml" },
    { name: "flows", type: "arazzo", url: "flows.yaml" },
    { type: "openapi", url: "nameless.yaml" },
  ]
  const steps = [
    "getA",
    "onEvent",
    "putB",
    "copyD",
    "missing",
    "one.missing",
    "two.getA",
    "$sourceDescriptions.one.putB",
    "$sourceDescriptions.one.nope",
    "$sourceDescriptions.flows.anything",
    "$sourceDescriptions.ghost.op",
  ].map((operationId, index) => ({ stepId: `s${index}`, operationId }))
  const data = doc([{ workflowId: "w", steps }], { sourceDescriptions: sources })
  const loaded = (url: string): unknown => ({ "one.yaml": openapi, "two.yaml": other })[url]

  it("checks operation ids against the operations of the source descriptions", () => {
    expect(lint("spec-step-operationId-resolved", data, {}, { sourceDocument: loaded })).toMatchSnapshot()
    expect(lint("spec-step-operationId-resolved", data, REDOCLY, { sourceDocument: loaded })).toMatchSnapshot()
  })

  it("does not check plain ids when a source description cannot be read", () => {
    expect(lint("spec-step-operationId-resolved", data, {}, { sourceDocument: () => 42 })).toEqual([
      '/workflows/0/steps/9/operationId Operation "anything" is not defined in source description "flows"',
      '/workflows/0/steps/10/operationId Source description "ghost" is not defined in "sourceDescriptions"',
    ])
  })
})

describe("shared nodes and malformed values", () => {
  const shared = {
    arazzo: "1.0.1",
    info: { title: "t", version: "1" },
    sourceDescriptions: [{ name: "api", type: "openapi", url: "api.yaml" }],
    workflows: [
      { workflowId: "a", steps: [{ stepId: "x", operationId: "o", onSuccess: { $ref: "#/x-shared" } }] },
      {
        workflowId: "b",
        steps: [{ stepId: "y", operationId: "o", onSuccess: { $ref: "#/x-shared" } }, { $ref: "#/x-missing" }],
      },
    ],
    "x-shared": [{ name: "go", type: "goto", stepId: "x" }],
  }

  it("enters an action list again in each workflow that shares it", () => {
    expect(lint("spec-action-stepId-defined", shared)).toEqual([
      '/x-shared/0/stepId Step "x" is not defined in the workflow',
    ])
    expect(walkArazzo(shared)).toBe(walkArazzo(shared))
    expect(walkArazzo(42).events.map((event) => event.ignored)).toEqual([true, true])
  })

  it("skips nodes struct rejects", () => {
    const data = doc([{ workflowId: 1, steps: "none", dependsOn: "x" }, "text", { workflowId: 1, steps: [] }])
    expect(lint("workflowId-unique", data)).toEqual([])
    expect(lint("stepId-unique", data)).toEqual([])
  })
})

describe("runtime expressions", () => {
  it.each([
    ["$request.query.a\\u00e9", "arazzo1_1", true],
    ["$request.query.a\\q", "arazzo1_1", false],
    ["$request.path.a\u0001", "arazzo1_1", false],
    ["$inputs.anything at all", "arazzo1", true],
    ["$request.body#/a~", "arazzo1", false],
  ] as const)("%s in %s: %s", (text, version, valid) => {
    expect(isRuntimeExpression(text, version)).toBe(valid)
  })
})

describe("cross-format rules", () => {
  it("drop the x-webhooks facet and run on Arazzo kinds", () => {
    const implementation = arazzoCrossRules["typed-enum"]
    if (implementation === undefined) throw new Error("typed-enum")
    const created = implementation.create({ profile: "redocly", options: {}, facets: [null, "x-webhooks"] })
    expect(created.tree?.kinds).toEqual(["arazzo:Schema"])
    expect(created.families).toEqual(["arazzo"])
  })
})

const lintAll = (data: unknown, request: Partial<NativeRuleRequest> = {}): string[] =>
  Object.entries(arazzoRules).flatMap(([id, implementation]) =>
    run(implementation, data, request, { formats: FORMATS }).map((line) => `${id} ${line}`),
  )

const EDGES_1_0 = {
  arazzo: "1.0.1",
  info: { title: "t", version: "1" },
  sourceDescriptions: [
    { name: "api", type: "openapi", url: "a.yaml" },
    { name: "two", type: "openapi", url: "b.yaml" },
  ],
  "x-d": "text",
  workflows: [
    { summary: "no id", steps: [{ stepId: "s", operationId: "o", description: { $ref: "#/x-d" } }] },
    { workflowId: "w2", steps: "x", outputs: "abc" },
    { workflowId: "w3", steps: [{ stepId: "s", operationId: "o" }], outputs: 7 },
    { workflowId: "a", dependsOn: [1, "b"], steps: [{ stepId: "s", operationId: "o", dependsOn: [1, "s"] }] },
    { workflowId: "b", dependsOn: ["c"], steps: [{ stepId: "s", operationId: "o" }] },
    { workflowId: "c", dependsOn: ["b"], steps: [{ stepId: "s", operationId: "o" }] },
    {
      workflowId: "sec",
      "x-security": [
        { scheme: { type: "apiKey" }, values: { apiKey: "k" } },
        { schemeName: 5, values: {} },
      ],
      steps: [
        {
          stepId: "s",
          "x-operation": { url: "u", method: "GET" },
          "x-security": [
            1,
            { scheme: { type: "oauth2", flows: { clientCredentials: {} } }, values: "x" },
            { scheme: { type: "http", scheme: "basic" }, values: { username: "u", password: "p" } },
            { scheme: { type: "oauth2", flows: {} }, values: { accessToken: "t" } },
          ],
          requestBody: { payload: {} },
          parameters: [{ reference: "$components.parameters.nameless" }, { reference: "$components.parameters.gone" }],
          successCriteria: [
            { condition: "x", type: "" },
            {
              condition: "x",
              context: "$response.body",
              type: { type: "jsonpath", version: "draft-goessner-dispatch-jsonpath-00" },
            },
          ],
        },
        { stepId: "t", operationId: "o", requestBody: { replacements: [null, { target: "/a", value: 1 }] } },
      ],
    },
  ],
  components: { parameters: { nameless: { value: 1 } } },
}

const EDGES_1_1 = {
  arazzo: "1.1.0",
  info: { title: "t", version: "1" },
  sourceDescriptions: [{ name: "api", type: 5, url: "a.yaml" }, "text"],
  workflows: [
    {
      workflowId: "w",
      steps: [
        {
          stepId: "s",
          operationId: "o",
          successCriteria: [
            { condition: "x", context: "$response.body", type: { type: "jsonpointer", version: "rfc6901" } },
            { condition: "x", context: "$response.body", type: { version: "x" } },
            { condition: "x", type: "" },
          ],
          outputs: { picked: { context: "$response.body", selector: "/a" } },
          onSuccess: [
            {
              name: "n",
              type: "goto",
              parameters: [
                { name: "p", value: { context: "$inputs.a" } },
                { name: "q", value: { context: "$inputs.a", selector: "/b" } },
                { name: "r", value: 1 },
              ],
            },
            { name: "end", type: "end" },
          ],
        },
      ],
    },
  ],
  components: {
    successActions: {
      shared: {
        name: "shared",
        type: "goto",
        workflowId: "w",
        parameters: [{ reference: "$components.parameters.p" }],
      },
    },
  },
}

describe("edge cases", () => {
  it.each([
    ["Arazzo 1.0", EDGES_1_0],
    ["Arazzo 1.1", EDGES_1_1],
  ])("%s", (_name, data) => {
    expect(lintAll(data)).toMatchSnapshot()
    expect(lintAll(data, REDOCLY)).toMatchSnapshot()
  })

  it("Arazzo 1.0 without components", () => {
    const { components: _components, ...data } = EDGES_1_0
    expect(lint("spec-step-parameters-in-required", { ...data, info: [] })).toEqual([])
  })
})
