import { describe, expect, it } from "vite-plus/test"
import { parameterBodySingle } from "../../../../src/native/openapi/parameters/body-single.ts"
import { parameterDescription } from "../../../../src/native/openapi/parameters/description.ts"
import { parameterFormConsumes } from "../../../../src/native/openapi/parameters/form-consumes.ts"
import { parameterPathDeclared } from "../../../../src/native/openapi/parameters/path-declared.ts"
import { parameterPathInTemplate } from "../../../../src/native/openapi/parameters/path-in-template.ts"
import { parameterPathRequired } from "../../../../src/native/openapi/parameters/path-required.ts"
import { parameterUnique } from "../../../../src/native/openapi/parameters/unique.ts"
import { pathsDocument, swaggerDocument } from "../../../../src/native/openapi/support/operation.ts"
import { expectExamples, lintWith } from "../../support/lint-with.ts"

const RULES = [
  parameterUnique,
  parameterPathDeclared,
  parameterPathInTemplate,
  parameterPathRequired,
  parameterDescription,
  parameterBodySingle,
  parameterFormConsumes,
]

const messages = async (rule: (typeof RULES)[number], text: string): Promise<string[]> =>
  (await lintWith(rule, text)).map((result) => `${result.path}: ${result.message}`)

const SHARED = [
  "  /pets/{id}:",
  "    parameters:",
  "      - $ref: '#/components/parameters/Id'",
  "      - { name: id, in: path, required: true }",
  "      - { name: other, in: path, required: true }",
  "      - 3",
  "      - { name: 3, in: query }",
  "    get:",
  "      parameters: [{ name: id, in: path, required: true, description: d }]",
  "      responses: {}",
  "    put: { responses: {} }",
  "  /toys/{toy}:",
  "    get: { responses: {} }",
  "components:",
  "  parameters:",
  "    Id: { name: id, in: path, required: true, description: d }",
  "  pathItems:",
  "    Item:",
  "      get: { parameters: [{ name: z, in: path, required: true }], responses: {} }",
  "webhooks:",
  "  hook:",
  "    post: { parameters: [{ name: w, in: path }], responses: {} }",
  "",
].join("\n")

describe("parameter rules", () => {
  it("behave as their examples say", async () => {
    for (const rule of RULES) await expectExamples(rule)
  })

  it("check lists on their own, references followed", async () => {
    const doc = pathsDocument(SHARED)
    expect(await messages(parameterUnique, doc)).toEqual([
      'paths./pets/{id}.parameters.1: Parameter "id" in "path" is not unique',
    ])
    expect(await messages(parameterPathDeclared, doc)).toEqual([
      'paths./toys/{toy}.get: Operation "GET /toys/{toy}" has no path parameter "toy"',
    ])
    expect(await messages(parameterPathInTemplate, doc)).toEqual([
      'paths./pets/{id}.parameters.2: Path parameter "other" does not appear in "/pets/{id}"',
    ])
    expect(await messages(parameterPathRequired, doc)).toEqual([
      'webhooks.hook.post.parameters.0: Path parameter "w" has no "required: true"',
    ])
    expect(await messages(parameterDescription, doc)).toContain(
      'paths./pets/{id}.parameters.2: Parameter "other" has no "description"',
    )
  })

  it("check OpenAPI 2.0 bodies and forms with path item parameters", async () => {
    const doc = swaggerDocument(
      [
        "  /a:",
        "    parameters: [{ name: a, in: body, schema: {} }, { name: f, in: formData, type: string }]",
        "    post:",
        "      parameters: [{ name: b, in: body, schema: {} }]",
        "      responses: {}",
        "    put:",
        "      parameters: [{ name: a, in: body, schema: {} }]",
        "      consumes: [3, 'multipart/form-data; boundary=x']",
        "      responses: {}",
        "    get: { responses: {} }",
        "",
      ].join("\n"),
      "consumes: [application/json]\n",
    )
    expect(await messages(parameterBodySingle, doc)).toEqual([
      'paths./a.post: Operation "POST /a" has more than one body parameter',
    ])
    expect(await messages(parameterFormConsumes, doc)).toEqual([
      'paths./a.get: Operation "GET /a" has form parameters but no form media type in "consumes"',
      'paths./a.post: Operation "POST /a" has form parameters but no form media type in "consumes"',
    ])
    const noConsumes = swaggerDocument(
      "  /a:\n    post:\n      parameters: [{ name: f, in: formData, type: string }]\n      responses: {}\n",
    )
    expect(await messages(parameterFormConsumes, noConsumes)).toHaveLength(1)
  })
})

describe("parameter-form-consumes without form parameters", () => {
  it("skips an operation without formData parameters", async () => {
    const doc = swaggerDocument(
      "  /a:\n    get: { parameters: [{ name: q, in: query, type: string }], responses: {} }\n",
    )
    expect(await messages(parameterFormConsumes, doc)).toEqual([])
  })
})
