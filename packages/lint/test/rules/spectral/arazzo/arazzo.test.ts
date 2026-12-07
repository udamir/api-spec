// fast-lint's Arazzo functions against spectral-rulesets 1.23.1's on edge cases and generated documents: results,
// throws (Spectral's functions read members without checks) and option errors must be identical.

import fc from "fast-check"
import { describe, expect, it } from "vite-plus/test"
import { ARAZZO_PAIRS, compareArazzo, compareHelper } from "../../arazzo-oracle.ts"
import {
  arazzoFunctions,
  arazzoRuntimeExpressionValidation,
  createArazzoDocumentSchema,
} from "../../../../src/rules/spectral/arazzo/index.ts"
import { has, list, member, optional, text } from "../../../../src/rules/spectral/arazzo/js.ts"
import { arazzo1_0 } from "../../../../src/model/index.ts"

const RUNS = Number(process.env["FAST_LINT_RUNS"] ?? 300)

const SPEC = {
  arazzo: "1.0.0",
  info: { title: "t", version: "1" },
  sourceDescriptions: [
    { name: "src", url: "https://x", type: "openapi" },
    { name: "flows", url: "https://y", type: "arazzo" },
  ],
  workflows: [
    {
      workflowId: "w1",
      inputs: { type: "object", properties: { a: { type: "string" } } },
      steps: [
        { stepId: "s1", operationId: "op", outputs: { out: "$response.body" } },
        { stepId: "s2", operationPath: "{$sourceDescriptions.src.url}#/paths/~1a/get" },
      ],
    },
    { workflowId: "w2", inputs: { $ref: "#/components/inputs/in" }, steps: [{ stepId: "t1", workflowId: "w1" }] },
  ],
  components: {
    inputs: { in: { type: "object", properties: { b: { type: "string" } } } },
    parameters: { p1: { name: "p", in: "query", value: 1 } },
    successActions: { done: { name: "done", type: "end" } },
    failureActions: { retry: { name: "retry", type: "retry", retryAfter: 1 }, none: null },
  },
}

const EXPRESSIONS = [
  "$url",
  "$method",
  "$statusCode",
  "$response.body",
  "$inputs.a",
  "$inputs.b",
  "$inputs.zz",
  "$outputs.x",
  "$steps.s1.outputs.out",
  "$steps.t1.outputs.out",
  "$steps.nope.outputs.x",
  "$steps.s1",
  "$workflows.w1.outputs.x",
  "$workflows.w1.steps.s1.outputs.out",
  "$workflows.w1.steps.zz.outputs.out",
  "$workflows.zz.outputs.x",
  "$workflows.w1",
  "$sourceDescriptions.src.op",
  "$sourceDescriptions.flows.w1",
  "$sourceDescriptions.flows",
  "$sourceDescriptions.zz.w1",
  "$components.inputs.in",
  "$components.parameters.p1",
  "$components.parameters.zz",
  "$components.parameters.constructor",
  "$components.parameters.p1.x",
  "$components.successActions.done",
  "$components.successActions.zz",
  "$components.successActions.toString",
  "$components.failureActions.retry",
  "$components.failureActions.zz",
  "$components.failureActions.__proto__",
  "$foo",
  "",
  "plain",
]

describe("arazzoRuntimeExpressionValidation", () => {
  const specs: unknown[] = [
    SPEC,
    undefined,
    null,
    "spec",
    {},
    { workflows: [] },
    { workflows: {} },
    { workflows: [null] },
    { workflows: [{ workflowId: "w1", steps: "ab" }] },
    { workflows: [{ workflowId: "w1", steps: "" }] },
    { workflows: [{ workflowId: "w1", steps: { length: 0 } }] },
    { workflows: [{ workflowId: "w1", steps: 5 }] },
    { workflows: [{ workflowId: "w1", steps: [null] }] },
    { workflows: [{ workflowId: "w1", steps: [] }, { steps: [{ stepId: "s1" }] }] },
    { workflows: [{ workflowId: "w1" }], components: null },
    { workflows: [{ inputs: "x" }] },
    { workflows: [{ inputs: { properties: "x" } }] },
    { workflows: [{ inputs: { properties: null } }] },
    { workflows: [{ inputs: { properties: { a: 1 } } }] },
    { workflows: [{ inputs: { $ref: 5 } }] },
    { workflows: [{ inputs: { $ref: "#/x/y" } }], x: { y: { properties: { a: 1 } } } },
    { workflows: [{ inputs: { $ref: "#/x/y" } }], x: { y: null } },
    { workflows: [{ inputs: { $ref: "#/x/y" } }], x: { y: "s" } },
    { workflows: [{ inputs: { $ref: "#/x/y/z" } }], x: { y: "s" } },
    { workflows: [{ inputs: { $ref: "#/constructor" } }] },
    { workflows: [{ inputs: { $ref: "#/x" } }], x: { properties: "p" } },
    { workflows: [{ inputs: { other: 1 } }] },
    { components: { parameters: "x", successActions: 5, failureActions: true } },
    { components: { parameters: { p1: 1 } } },
  ]
  const expressions: unknown[] = [...EXPRESSIONS, undefined, null, 0, 5, true, [], {}]
  const indexes = [undefined, 0, 1, 5, -1]

  it("equals Spectral's on every expression, document and workflow index", () => {
    let checks = 0
    for (const spec of specs)
      for (const expression of expressions)
        for (const index of indexes) {
          const { expected, actual } = compareHelper("arazzoRuntimeExpressionValidation", [expression, spec, index])
          expect({ expression, spec, index, actual }).toEqual({ expression, spec, index, actual: expected })
          checks++
        }
    expect(checks).toBe(specs.length * expressions.length * indexes.length)
  })

  it("is true for a known prefix without a document, false for nothing", () => {
    expect(arazzoRuntimeExpressionValidation("$steps.x.y")).toBe(true)
    expect(arazzoRuntimeExpressionValidation("")).toBe(false)
    expect(arazzoRuntimeExpressionValidation(undefined)).toBe(false)
  })
})

describe("arazzoCriterionValidation", () => {
  const criteria: unknown[] = [
    { condition: "$statusCode == 200" },
    { condition: "" },
    { condition: "   " },
    { condition: 5 },
    {},
    { condition: "x", type: "simple" },
    { condition: "x", type: "simple", context: "$response.body" },
    { condition: "x", type: "simple", context: null },
    { condition: "x", type: { type: "jsonpath", version: "draft-goessner-dispatch-jsonpath-00" }, context: "$url" },
    { condition: "x", type: { type: "jsonpath" }, context: "$url" },
    { condition: "x", type: [], context: "$url" },
    { condition: "x", type: null },
    { condition: "^a(", type: "regex", context: "$url" },
    { condition: "^a$", type: "regex", context: "$url" },
    { type: "regex", context: "$url" },
    { condition: ["("], type: "regex", context: "$url" },
    { condition: "x", context: "bad" },
    { condition: "x", context: "$steps.zz.x" },
    { condition: "x", context: 5 },
    { condition: "x", context: "" },
    null,
    "criterion",
  ]

  it("equals Spectral's", () => {
    for (const criterion of criteria)
      for (const spec of [SPEC, undefined]) {
        const { expected, actual } = compareHelper("arazzoCriterionValidation", [criterion, ["a", 0], spec])
        expect({ criterion, actual }).toEqual({ criterion, actual: expected })
      }
  })
})

/** Documents that make Spectral's functions take their rarely used branches or throw. */
const EDGE_DOCUMENTS: unknown[] = [
  SPEC,
  null,
  undefined,
  "text",
  {},
  { workflows: null },
  { workflows: {} },
  { workflows: [null] },
  { workflows: ["w"] },
  { workflows: [{}] },
  { workflows: [{ steps: null }] },
  { workflows: [{ steps: {} }] },
  { workflows: [{ steps: [null] }] },
  { workflows: [{ steps: ["s"] }] },
  { workflows: [{ steps: [{}] }] },
  { sourceDescriptions: [], workflows: [] },
  { sourceDescriptions: {}, workflows: [] },
  { sourceDescriptions: [null], workflows: [] },
  { sourceDescriptions: [{ name: "src" }], workflows: null },
  { sourceDescriptions: [{ name: "src" }], workflows: [null] },
  { sourceDescriptions: [{ name: "src" }], workflows: [{ steps: [null] }] },
  { sourceDescriptions: [{ name: "src" }], workflows: [{ steps: [{ operationId: 5 }] }] },
  { sourceDescriptions: [{ name: "src" }], workflows: [{ steps: [{ workflowId: 5 }] }] },
  { sourceDescriptions: [{}], workflows: [{ steps: [{ stepId: "a", operationId: "$foo" }] }] },
  {
    sourceDescriptions: [{ name: "src" }],
    workflows: [
      {
        workflowId: "w",
        steps: [
          { stepId: "a", operationId: "$sourceDescriptions.src.op" },
          { stepId: "b", operationId: "$sourceDescriptions.zz.op" },
          { stepId: "c", operationId: "$bad.src" },
          { stepId: "d", operationPath: 5 },
          { stepId: "e", operationPath: ["{$sourceDescriptions.src.url}#/a"] },
          { stepId: "f", operationPath: "{$sourceDescriptions.zz.url}#/a" },
          { stepId: "g", workflowId: "$sourceDescriptions.zz.w" },
          { stepId: "h", workflowId: "$bad" },
          { stepId: "i", workflowId: "local", operationId: "plain" },
        ],
      },
    ],
  },
  { workflows: [{ steps: [{ requestBody: "body" }] }] },
  { workflows: [{ steps: [{ requestBody: { contentType: 5, payload: "$bad", replacements: [null] } }] }] },
  {
    workflows: [
      {
        workflowId: "w",
        steps: [
          {
            stepId: "s",
            requestBody: {
              contentType: "application/json",
              payload: "$steps.s.outputs.x",
              replacements: [{ target: "/a", value: "$steps.zz.x" }, { value: "$inputs.a" }, { target: "", value: 5 }],
            },
          },
        ],
      },
    ],
  },
  { workflows: [{ steps: [{ successCriteria: [null] }] }] },
  { workflows: [{ steps: [{ successCriteria: [{ condition: "x", context: "$bad" }] }] }] },
  { workflows: [{ dependsOn: [1, "w", "w", "$bad", "$sourceDescriptions.flows", "$sourceDescriptions.src.x"] }] },
  { sourceDescriptions: null, workflows: [{ workflowId: "w", dependsOn: ["w"] }] },
  {
    sourceDescriptions: [{ name: "flows", type: "arazzo" }],
    workflows: [{ dependsOn: ["$sourceDescriptions.flows", "$sourceDescriptions.flows.w1"] }],
  },
  { sourceDescriptions: "s", workflows: [] },
  { sourceDescriptions: [{ type: "arazzo" }], workflows: [{ dependsOn: ["$sourceDescriptions..x"] }] },
  { workflows: [{ workflowId: 1 }, { workflowId: 1 }, { workflowId: "a" }, { workflowId: "a" }, null, "w"] },
  { workflows: [{ outputs: { "bad name": "$url", ok: "", n: "$steps.zz.x" } }, { outputs: [] }, { outputs: null }] },
  { workflows: [{ outputs: { a: 5 } }] },
  { workflows: [{ steps: [{ outputs: { "1": "$url", b: "$inputs.a" } }, { outputs: {} }] }] },
  { workflows: [{ steps: [{ outputs: { a: 5 } }] }] },
  { workflows: [{ outputs: {} }] },
  { steps: [{ stepId: "a" }, { stepId: "a" }, {}, { stepId: "b" }] },
  { steps: [{ stepId: 5 }] },
  { steps: {} },
]

const ACTION_DOCUMENTS: unknown[] = [
  {
    ...SPEC,
    workflows: [
      {
        workflowId: "w1",
        failureActions: [
          { name: "a", type: "goto", stepId: "s1" },
          { reference: "$components.failureActions.retry" },
          { reference: "$components.failureActions.zz" },
          { reference: "$components.failureActions.none" },
          { reference: "$components.failureActions.constructor" },
          { reference: "$components.failureActions.__proto__" },
          { reference: "$components.parameters.p1" },
          { reference: "$steps.s1.outputs.x" },
        ],
        successActions: [
          { name: "done", type: "end" },
          { reference: "$components.successActions.done" },
          { reference: "$components.successActions.zz" },
          { reference: "$components.successActions.toString" },
          { reference: "$steps.s1.x" },
          { reference: "$bad" },
        ],
        steps: [
          {
            stepId: "s1",
            onFailure: [
              { name: "a", type: "retry", workflowId: "w1", stepId: "s1" },
              { name: "b", type: "goto", workflowId: "$sourceDescriptions.flows.w1" },
              { name: "c", type: "goto", workflowId: "$sourceDescriptions.zz.w1" },
              { name: "d", type: "goto", workflowId: "zz" },
              { name: "e", type: "goto", stepId: "zz", criteria: [{ condition: "" }, null] },
              { name: "e", type: "end" },
              { name: 5, type: "end" },
            ],
            onSuccess: [
              { name: "done", type: "goto", stepId: "s2" },
              {
                name: "x",
                type: "goto",
                workflowId: "w2",
                stepId: "s1",
                criteria: [{ condition: "x", type: "regex" }],
              },
              { name: "x", type: "retry" },
              { name: "y" },
              "s",
            ],
          },
          { stepId: "s2", onFailure: [{ name: "f", type: "goto", workflowId: 5 }] },
        ],
      },
    ],
  },
  { workflows: [{ failureActions: "x", steps: [{}] }] },
  { workflows: [{ successActions: {}, steps: [{}] }] },
  { workflows: [{ failureActions: [{ reference: 5 }], steps: [{}] }] },
  { workflows: [{ successActions: [{ reference: null }], steps: [{}] }] },
  { workflows: [{ steps: [{ onFailure: [{ name: "a", type: "goto", workflowId: "$x" }] }] }], sourceDescriptions: {} },
  {
    workflows: [{ steps: [{ onFailure: [{ name: "a", type: "goto", workflowId: "$url" }] }] }],
    sourceDescriptions: null,
  },
  {
    workflows: [{ steps: [{ onFailure: [{ name: "a", type: "goto", workflowId: "$url" }] }] }],
    sourceDescriptions: [null],
  },
  { workflows: [{ steps: [{ onFailure: [{ name: "a", type: "goto", workflowId: "w" }] }] }, null] },
  { workflows: [{ steps: [{ onFailure: [{ name: "a", type: "goto", stepId: "x" }] }, null] }] },
  { workflows: [{ steps: [{ onSuccess: [{ name: "a", type: "goto", criteria: {} }] }] }] },
]

const PARAMETER_DOCUMENTS: unknown[] = [
  {
    ...SPEC,
    workflows: [
      {
        workflowId: "w1",
        inputs: { properties: { a: {} } },
        parameters: [
          { name: "p", in: "query", value: "$inputs.a" },
          { reference: "$components.parameters.p1" },
          { reference: "$components.parameters.zz" },
          { reference: "$components.parameters.constructor" },
          { reference: "$steps.s1.outputs.x" },
          { reference: "$bad" },
          { name: "p", in: "query" },
          { name: 5 },
          { name: "q", in: 5 },
        ],
        steps: [
          {
            stepId: "s1",
            operationId: "op",
            parameters: [
              { name: "p", in: "query", value: "$steps.s1.outputs.x" },
              { name: "r", value: "$workflows.w1.steps.s1.x" },
              { name: "r", value: "$workflows.w1.steps.zz.x" },
              { name: "t", in: "header", value: "$bad" },
              { name: "u", in: "header", value: "$steps.zz.x" },
              { name: "v", value: 5 },
            ],
          },
          { stepId: "s2", workflowId: "w2", parameters: [{ name: "x", in: "query" }] },
          { stepId: "s3", operationPath: "p", parameters: [{ name: "x" }] },
          { stepId: "s4", parameters: [] },
          { stepId: "s5", parameters: 0 },
        ],
      },
    ],
  },
  { workflows: [{ parameters: null, steps: [{ parameters: [{ reference: 5 }] }] }] },
  { workflows: [{ parameters: "x", steps: [{ parameters: [{}] }] }] },
  { workflows: [{ steps: [{ parameters: "x" }] }] },
  { workflows: [{ steps: [null] }] },
  { workflows: [{ steps: [{ parameters: [{ name: "a", in: "path" }, { name: "a", in: "path" }, { name: "a" }] }] }] },
]

describe("Spectral's Arazzo rule functions", () => {
  const names = Object.keys(ARAZZO_PAIRS).sort()
  const documents = [...EDGE_DOCUMENTS, ...ACTION_DOCUMENTS, ...PARAMETER_DOCUMENTS]

  it("are the 12 functions of the ruleset, named as Spectral's, with the same option validators", () => {
    expect(names).toHaveLength(12)
    for (const [oracle, fn] of Object.values(ARAZZO_PAIRS)) {
      expect(fn.name).toBe(oracle.name)
      expect(typeof fn.validator).toBe(typeof oracle.validator)
    }
  })

  it.each(names)("%s equals Spectral's on edge cases", async (name) => {
    for (const formats of [["arazzo1_0"], [], null])
      for (const document of documents) {
        const { expected, actual } = await compareArazzo(name, document, null, { formats })
        expect({ document, formats, actual }).toEqual({ document, formats, actual: expected })
      }
  })

  it.each(names)("%s validates options as Spectral's", async (name) => {
    for (const options of [null, {}, 1, "x", undefined]) {
      const { expected, actual } = await compareArazzo(name, SPEC, options, { formats: ["arazzo1_0"] })
      expect({ options, actual }).toEqual({ options, actual: expected })
    }
  })
})

describe("arazzoDocumentSchema", () => {
  it("reports a schema that cannot be compiled as one result", () => {
    const fn = createArazzoDocumentSchema({ arazzo1_0: { $ref: "#/missing" } })
    const context = { document: { formats: new Set([arazzo1_0]) } }
    expect(fn({}, null, context as never)).toEqual([
      { message: expect.stringContaining("can't resolve reference #/missing"), path: [] },
    ])
  })
})

describe("JavaScript semantics helpers", () => {
  it("read members, `in` and methods as JavaScript does", () => {
    expect(member("ab", "length")).toBe(2)
    expect(() => member(null, "a")).toThrow(TypeError)
    expect(optional(undefined, "a")).toBeUndefined()
    expect(has("toString", {})).toBe(true)
    expect(has("x", () => undefined)).toBe(false)
    expect(() => has("a", "s")).toThrow(TypeError)
    expect(() => list("s")).toThrow(TypeError)
    expect(() => text(1)).toThrow(TypeError)
    expect(Object.keys(arazzoFunctions)).toHaveLength(11)
  })
})

// Generated documents ------------------------------------------------------------------------------------------

const weird = fc.constantFrom<unknown>(null, 0, 1, true, "", "x", [], {})
const name = fc.constantFrom("s1", "s2", "t1", "w1", "w2", "p", "a", "done", "retry", "constructor")
const expression = fc.oneof(fc.constantFrom(...EXPRESSIONS), weird)
const maybe = <T>(arbitrary: fc.Arbitrary<T>) => fc.option(arbitrary, { nil: undefined })
/** Mostly the structured value, sometimes a value of another type. */
const often = (arbitrary: fc.Arbitrary<unknown>) => fc.oneof({ arbitrary, weight: 6 }, { arbitrary: weird, weight: 1 })

const criterion = often(
  fc.record(
    {
      condition: fc.oneof(fc.constantFrom("$statusCode == 200", "^a(", "^a$", ""), weird),
      type: fc.oneof(
        fc.constantFrom<unknown>(
          "simple",
          "regex",
          "jsonpath",
          { type: "jsonpath" },
          { type: "xpath", version: "xpath-30" },
        ),
        weird,
      ),
      context: expression,
    },
    { requiredKeys: [] },
  ),
)

const action = fc.oneof(
  fc.record(
    {
      name: fc.oneof(name, weird),
      type: fc.constantFrom<unknown>("goto", "retry", "end", 5),
      workflowId: fc.oneof(name, expression),
      stepId: fc.oneof(name, weird),
      criteria: often(fc.array(criterion, { maxLength: 2 })),
    },
    { requiredKeys: [] },
  ),
  fc.record({ reference: expression }),
  weird,
)

const parameter = fc.oneof(
  fc.record(
    { name: fc.oneof(name, weird), in: fc.constantFrom<unknown>("query", "header", 5), value: expression },
    { requiredKeys: [] },
  ),
  fc.record({ reference: expression }),
  weird,
)

const outputs = often(
  fc.dictionary(
    fc.constantFrom("a", "b c", "1", "x.y"),
    fc.oneof({ arbitrary: fc.constantFrom(...EXPRESSIONS), weight: 9 }, { arbitrary: weird, weight: 1 }),
    { maxKeys: 3 },
  ),
)

const step = often(
  fc.record(
    {
      stepId: fc.oneof(name, weird),
      operationId: fc.oneof(fc.constantFrom("op", "$sourceDescriptions.src.op", "$x"), weird),
      operationPath: fc.oneof(
        fc.constantFrom("{$sourceDescriptions.src.url}#/a", "{$sourceDescriptions.zz.url}#/a"),
        weird,
      ),
      workflowId: fc.oneof(name, expression),
      parameters: often(fc.array(parameter, { maxLength: 3 })),
      onSuccess: often(fc.array(action, { maxLength: 3 })),
      onFailure: often(fc.array(action, { maxLength: 3 })),
      successCriteria: often(fc.array(criterion, { maxLength: 2 })),
      requestBody: often(
        fc.record(
          {
            contentType: fc.oneof(fc.constantFrom("application/json", "bad"), weird),
            payload: expression,
            replacements: often(
              fc.array(often(fc.record({ target: maybe(fc.constantFrom("/a", "")), value: expression })), {
                maxLength: 2,
              }),
            ),
          },
          { requiredKeys: [] },
        ),
      ),
      outputs,
    },
    { requiredKeys: [] },
  ),
)

const workflow = often(
  fc.record(
    {
      workflowId: fc.oneof(name, weird),
      inputs: fc.oneof(
        fc.constantFrom<unknown>({ properties: { a: {} } }, { $ref: "#/components/inputs/in" }, { $ref: "#/x" }),
        weird,
      ),
      steps: often(fc.array(step, { maxLength: 3 })),
      parameters: often(fc.array(parameter, { maxLength: 2 })),
      successActions: often(fc.array(action, { maxLength: 2 })),
      failureActions: often(fc.array(action, { maxLength: 2 })),
      dependsOn: often(fc.array(fc.oneof(name, expression), { maxLength: 3 })),
      outputs,
    },
    { requiredKeys: [] },
  ),
)

const document = fc.record(
  {
    arazzo: fc.constantFrom("1.0.0", "1.0.1", 1),
    info: fc.constantFrom<unknown>({ title: "t", version: "1" }, {}),
    sourceDescriptions: fc.oneof(
      fc.array(
        fc.oneof(
          fc.record(
            {
              name: fc.constantFrom("src", "flows", 5),
              url: fc.constant("https://x"),
              type: fc.constantFrom("openapi", "arazzo"),
            },
            { requiredKeys: [] },
          ),
          weird,
        ),
        { maxLength: 2 },
      ),
      weird,
    ),
    workflows: often(fc.array(workflow, { maxLength: 3 })),
    components: fc.constantFrom<unknown>(SPEC.components, { parameters: "x" }, null, undefined),
  },
  { requiredKeys: ["workflows"] },
)

describe("generated documents", () => {
  it.each(Object.keys(ARAZZO_PAIRS).sort())("%s equals Spectral's", async (fnName) => {
    const seen = { results: 0, throws: 0 }
    await fc.assert(
      fc.asyncProperty(document, async (doc) => {
        const json = JSON.parse(JSON.stringify(doc)) as { workflows: unknown }
        // The document (rules given `$`) and each workflow (rules given `$.workflows[*]`).
        for (const input of [json, ...(Array.isArray(json.workflows) ? json.workflows : [])]) {
          const { expected, actual } = await compareArazzo(fnName, input, null, { formats: ["arazzo1_0"] })
          expect({ input, actual }).toEqual({ input, actual: expected })
          if (actual === "throws") seen.throws++
          else if (actual !== "[]") seen.results++
        }
      }),
      { numRuns: RUNS },
    )
    if (process.env["FAST_LINT_COUNT"] === "1") console.log(`${fnName}: ${RUNS} documents`, seen)
  })
})
