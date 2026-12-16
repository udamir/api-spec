import { describe, expect, it } from "vite-plus/test"
import { documentStructure } from "../../../../src/native/arazzo/structure/document-structure.ts"
import { expectExamples } from "../../support/lint-with.ts"
import { doc, flow, large, lines } from "../support.ts"

const rule = documentStructure

/** A step whose one criterion has a type. */
const criteria = (type: unknown) => [
  { stepId: "s", operationId: "o", successCriteria: [{ context: "$response.body", condition: "$.a", type }] },
]

describe("document-structure (arazzo)", () => {
  it("behaves as its examples say", async () => {
    await expectExamples(rule)
  })

  it("reports missing required members, wrong types and empty lists", async () => {
    expect(
      await lines(rule, JSON.stringify({ arazzo: "1.0.1", $self: "x", info: { title: 1 }, workflows: [] })),
    ).toEqual([
      ' Document requires member "sourceDescriptions"',
      '$self Document does not allow member "$self"',
      'info Info requires member "version"',
      'info.title Member "title" of Info is a number, not a string',
      'workflows Document has an empty "workflows"',
    ])
  })

  it("reports list items and map members of the wrong type", async () => {
    expect(
      await lines(rule, flow([{ stepId: "s", operationId: "o", outputs: { a: 1 } }, "x"], { dependsOn: [1] })),
    ).toEqual([
      'workflows.0.dependsOn.0 Item of "dependsOn" is a number, not a string',
      'workflows.0.steps.0.outputs.a Value of "a" in "outputs" is a number, not a string',
      'workflows.0.steps.1 Item of "steps" is a string, not an object',
    ])
    expect(
      await lines(rule, flow([{ stepId: "s", operationId: "o", outputs: { a: { context: "$x" } } }], {}, "1.1.0")),
    ).toEqual([
      'workflows.0.steps.0.outputs.a Selector requires member "selector"',
      'workflows.0.steps.0.outputs.a Selector requires member "type"',
    ])
  })

  it("reports values outside the allowed ones, negative numbers and excluded pairs", async () => {
    const step = {
      stepId: "s",
      operationId: "o",
      parameters: [{ name: "p", in: "querystring", value: 1 }],
      onFailure: [{ name: "f", type: "retry", retryAfter: -1, retryLimit: 1.5, stepId: "s", workflowId: "w" }],
      onSuccess: [{ name: "n", type: "jump" }],
    }
    expect(await lines(rule, flow([step]))).toEqual([
      'workflows.0.steps.0.onFailure.0 Failure action has both "stepId" and "workflowId"',
      'workflows.0.steps.0.onFailure.0.retryAfter Member "retryAfter" of Failure action is negative',
      'workflows.0.steps.0.onFailure.0.retryLimit Member "retryLimit" of Failure action is a number, not an integer',
      'workflows.0.steps.0.onSuccess.0.type Member "type" of Success action is "jump", not "end" or "goto"',
      'workflows.0.steps.0.parameters.0.in Member "in" of Parameter is "querystring", not "path", "query", "header" or "cookie"',
    ])
    expect(await lines(rule, flow([step], {}, "1.1.0"))).toEqual([
      'workflows.0.steps.0.onFailure.0 Failure action has both "stepId" and "workflowId"',
      'workflows.0.steps.0.onFailure.0.retryAfter Member "retryAfter" of Failure action is negative',
      'workflows.0.steps.0.onFailure.0.retryLimit Member "retryLimit" of Failure action is a number, not an integer',
      'workflows.0.steps.0.onSuccess.0.type Member "type" of Success action is "jump", not "end" or "goto"',
    ])
  })

  it("allows extensions where the object may be extended, never in a Reusable Object", async () => {
    const step = {
      stepId: "s",
      operationId: "o",
      "x-a": 1,
      parameters: [{ reference: "$components.parameters.p", "x-b": 1, other: 2 }],
    }
    expect(await lines(rule, flow([step]))).toEqual([
      'workflows.0.steps.0.parameters.0.other Reusable object does not allow member "other"',
      'workflows.0.steps.0.parameters.0.x-b Reusable object does not allow member "x-b"',
    ])
  })

  it("knows the members 1.1 adds and rejects them in 1.0", async () => {
    const step = {
      stepId: "s",
      channelPath: "{$sourceDescriptions.api.url}#/channels/a",
      action: "send",
      timeout: 5,
      dependsOn: [],
    }
    expect(await lines(rule, flow([step], {}, "1.1.0"))).toEqual([])
    expect(await lines(rule, flow([step]))).toEqual([
      'workflows.0.steps.0.action Step does not allow member "action"',
      'workflows.0.steps.0.channelPath Step does not allow member "channelPath"',
      'workflows.0.steps.0.dependsOn Step does not allow member "dependsOn"',
      'workflows.0.steps.0.timeout Step does not allow member "timeout"',
    ])
    expect(await lines(rule, flow([{ stepId: "s", operationId: "o", successCriteria: [] }], {}, "1.1.0"))).toEqual([
      'workflows.0.steps.0.successCriteria Step has an empty "successCriteria"',
    ])
  })

  it('rejects "in" in action parameters (1.1)', async () => {
    const step = {
      stepId: "s",
      operationId: "o",
      onSuccess: [{ name: "n", type: "goto", workflowId: "w", parameters: [{ name: "a", in: "query", value: 1 }] }],
    }
    expect(await lines(rule, flow([step], {}, "1.1.0"))).toEqual([
      'workflows.0.steps.0.onSuccess.0.parameters.0.in Action parameter does not allow member "in"',
    ])
  })

  it("checks component keys, input schemas and expression type versions", async () => {
    const components = {
      inputs: { "a b": { type: "object" }, ok: true, bad: 3 },
      parameters: { p: { name: "p", in: "query", value: 1 } },
      "x-extra": { "any key": 1 },
    }
    expect(await lines(rule, doc({ components }))).toEqual([
      'components.inputs.a b Component name "a b" does not match "^[a-zA-Z0-9._-]+$"',
      'components.inputs.bad Value of "bad" in "inputs" is a number, not an object or a boolean',
    ])
    expect(await lines(rule, flow(criteria({ type: "jsonpath", version: "rfc9535" })))).toEqual([
      'workflows.0.steps.0.successCriteria.0.type.version Expression type "jsonpath" has version "rfc9535", not "draft-goessner-dispatch-jsonpath-00"',
    ])
    expect(await lines(rule, flow(criteria({ type: "jsonpath", version: "rfc9535" }), {}, "1.1.0"))).toEqual([])
    expect(await lines(rule, flow(criteria({ type: "json", version: 1 }), {}, "1.1.0"))).toEqual([
      'workflows.0.steps.0.successCriteria.0.type.type Member "type" of Expression type is "json", not "jsonpath", "xpath" or "jsonpointer"',
      'workflows.0.steps.0.successCriteria.0.type.version Member "version" of Expression type is a number, not a string',
    ])
    expect(await lines(rule, flow(criteria(5)))).toEqual([
      'workflows.0.steps.0.successCriteria.0.type Member "type" of Criterion is a number, not a string or an object',
    ])
  })

  it("accepts the specification's own examples", async () => {
    const text = JSON.stringify({
      arazzo: "1.0.1",
      info: { title: "A pet purchasing workflow", summary: "s", description: "d", version: "1.0.1" },
      sourceDescriptions: [{ name: "petStoreDescription", url: "https://example.com/openapi.yaml", type: "openapi" }],
      workflows: [
        {
          workflowId: "loginUserAndRetrievePet",
          inputs: { type: "object", properties: { username: { type: "string" } } },
          steps: [
            {
              stepId: "loginStep",
              operationId: "loginUser",
              parameters: [
                { name: "username", in: "query", value: "$inputs.username" },
                { reference: "$components.parameters.page", value: 1 },
              ],
              successCriteria: [{ condition: "$statusCode == 200" }],
              requestBody: {
                contentType: "application/json",
                payload: { a: 1 },
                replacements: [{ target: "/a", value: 10 }],
              },
              outputs: { tokenExpires: "$response.header.X-Expires-After" },
            },
          ],
          successActions: [{ name: "done", type: "end" }],
          failureActions: [
            {
              name: "retry",
              type: "retry",
              retryAfter: 1,
              retryLimit: 5,
              criteria: [{ condition: "$statusCode == 503" }],
            },
          ],
        },
      ],
      components: { parameters: { page: { name: "page", in: "query", value: 1 } } },
    })
    expect(await lines(rule, text)).toEqual([])
  })

  it("gives nothing on a large, deeply nested valid description", async () => {
    expect(await lines(rule, large())).toEqual([])
  })
})
