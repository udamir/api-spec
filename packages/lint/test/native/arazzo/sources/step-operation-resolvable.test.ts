import { describe, expect, it } from "vite-plus/test"
import { lintDocument } from "../../../../src/engine/embed.ts"
import { compilePreset } from "../../../../src/native/index.ts"
import { stepOperationResolvable } from "../../../../src/native/arazzo/sources/step-operation-resolvable.ts"
import { expectExamples } from "../../support/lint-with.ts"
import { large, lines } from "../support.ts"

const spec = stepOperationResolvable
const ruleset = compilePreset({ specs: [spec], byId: () => [spec] }, "all")

const pets = {
  openapi: "3.1.0",
  info: { title: "Pets", version: "1" },
  paths: {
    "/pets": {
      get: { operationId: "listPets" },
      head: { summary: "no id" },
      parameters: [],
      post: {
        operationId: "addPet",
        callbacks: { done: { "{$url}": { post: { operationId: "petAdded" } }, bad: 1 }, other: 1 },
      },
      put: "not an operation",
      additionalOperations: { COPY: { operationId: "copyPets" } },
    },
    "/stores": { $ref: "#/components/pathItems/stores" },
    "/again": { $ref: "#/components/pathItems/stores" },
    "/none": { $ref: "#/components/pathItems/none" },
  },
  webhooks: { added: { post: { operationId: "onAdded" } } },
  components: { pathItems: { stores: { get: { operationId: "listStores" } } } },
}

const run = async (steps: unknown[], sources: unknown[], documents: Record<string, unknown>): Promise<string[]> => {
  const data = {
    arazzo: "1.0.1",
    info: { title: "T", version: "1" },
    sourceDescriptions: sources,
    workflows: [{ workflowId: "w", steps }],
  }
  const results = await lintDocument({ data, source: "/ws/flow.arazzo.yaml" }, ruleset, {
    sourceDocuments: new Map(Object.entries(documents)),
  })
  return results.map((result) => `${result.path.join(".")} ${result.message}`).sort()
}

describe("step-operation-resolvable", () => {
  it("behaves as its examples say", async () => {
    await expectExamples(spec)
  })

  it("finds operations of paths, path item references, callbacks, additional operations and webhooks", async () => {
    const steps = ["listPets", "addPet", "petAdded", "copyPets", "listStores", "onAdded", "missing"].map(
      (operationId, i) => ({
        stepId: `s${i}`,
        operationId,
      }),
    )
    expect(await run(steps, [{ name: "pets", url: "pets.yaml", type: "openapi" }], { "pets.yaml": pets })).toEqual([
      'workflows.0.steps.6.operationId Operation "missing" is not in source description "pets"',
    ])
  })

  it("resolves operation IDs given by expression, and needs one when several sources may hold them", async () => {
    const sources = [
      { name: "pets", url: "pets.yaml", type: "openapi" },
      { name: "swagger", url: "swagger.yaml" },
      { name: "flows", url: "flows.arazzo.yaml", type: "arazzo" },
      { name: "remote", url: "https://example.com/api.yaml" },
      { name: "plain", url: "plain.yaml" },
    ]
    const steps = [
      { stepId: "a", operationId: "$sourceDescriptions.pets.listPets" },
      { stepId: "b", operationId: "$sourceDescriptions.pets.nothing" },
      { stepId: "c", operationId: "$sourceDescriptions.nope.listPets" },
      { stepId: "d", operationId: "$sourceDescriptions.remote.x" },
      { stepId: "e", operationId: "$sourceDescriptions.pets" },
      { stepId: "f", operationId: "listPets" },
      { stepId: "g", operationId: "$sourceDescriptions.swagger.getUser" },
      { stepId: "h", operationId: "$sourceDescriptions.plain.x" },
    ]
    const documents = {
      "pets.yaml": pets,
      "swagger.yaml": { swagger: "2.0", paths: { "/u": { get: { operationId: "getUser" } } } },
      "plain.yaml": { title: 1 },
    }
    expect(await run(steps, sources, documents)).toEqual([
      'workflows.0.steps.1.operationId Operation "nothing" is not in source description "pets"',
      'workflows.0.steps.2.operationId Source description "nope" is not defined',
      'workflows.0.steps.5.operationId Operation "listPets" does not name its source description, which several source descriptions need',
    ])
  })

  it("skips a plain operation ID when no source description has a name", async () => {
    expect(await run([{ stepId: "a", operationId: "x" }], [{ url: "a.yaml" }], {})).toEqual([])
    expect(await run([{ stepId: "a", operationId: "x" }], [{ name: "a" }], {})).toEqual([])
  })

  it("resolves operation paths in the named source description", async () => {
    const steps = [
      { stepId: "a", operationPath: "{$sourceDescriptions.pets.url}#/paths/~1pets/get" },
      { stepId: "b", operationPath: "{$sourceDescriptions.pets.url}#/paths/~1pets/delete" },
      { stepId: "c", operationPath: "{$sourceDescriptions.nope.url}#/paths/~1pets/get" },
      { stepId: "d", operationPath: "{$sourceDescriptions.remote.url}#/paths/~1pets/get" },
      { stepId: "e", operationPath: "https://example.com/api.yaml#/paths/~1pets/get" },
    ]
    const sources = [
      { name: "pets", url: "pets.yaml", type: "openapi" },
      { name: "remote", url: "https://example.com/api.yaml" },
    ]
    expect(await run(steps, sources, { "pets.yaml": pets })).toEqual([
      'workflows.0.steps.1.operationPath Operation path "{$sourceDescriptions.pets.url}#/paths/~1pets/delete" does not resolve in source description "pets"',
      'workflows.0.steps.2.operationPath Source description "nope" is not defined',
    ])
  })

  it("gives nothing on a large description whose source is not loaded", async () => {
    expect(await lines(spec, large())).toEqual([])
  })
})
