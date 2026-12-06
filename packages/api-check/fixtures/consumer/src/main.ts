// Runs the consumer against the installed packages and prints one JSON object per checked entry; the suite compares it
// with `expected.json`. Only public entries are imported.

import { DocumentValidator, SchemaValidator } from "@aspec/jv"
import { exampleSites, exampleValidator } from "@aspec/jv/examples"
import { lint } from "@aspec/lint"
import { registerKinds } from "@aspec/lint/kinds"
import { overlay } from "./overlay.ts"
import { serverUrls, summaryLength, uniqueTags } from "./rules.ts"

const document = {
  openapi: "3.1.0",
  info: { title: "Pets", version: "1.0.0" },
  paths: {
    "/pets": {
      get: { operationId: "listPets", tags: ["pets"], responses: { "200": { description: "ok" } } },
      post: { tags: ["pets"], responses: { "201": { description: "created" } } },
    },
  },
  components: {
    schemas: { Pet: { type: "object", required: ["name"], properties: { name: { type: "string" } }, example: { id: 1 } } },
  },
}

const rule = (): unknown => ({
  definitions: [summaryLength, uniqueTags, serverUrls].map((definition) => ({
    id: definition.id,
    severity: definition.severity,
    kinds: definition.kinds,
    paths: Object.keys(definition.paths ?? {}),
    collector: definition.create !== undefined && definition.finalize !== undefined,
    options: definition.options?.defaults ?? null,
  })),
})

const kinds = (): unknown => {
  registerKinds(overlay)
  let duplicate = "accepted"
  try {
    registerKinds(overlay)
  } catch (error) {
    duplicate = error instanceof Error ? error.message : String(error)
  }
  return { family: overlay.family, detects: overlay.detect({ overlay: "1.0.0" }), duplicate }
}

const jv = (): unknown => {
  const validator = new SchemaValidator()
  const standalone = validator.results({ name: 1 }, ["body"], { schema: { properties: { name: { type: "string" } } } })
  const validatorOfDocument = new DocumentValidator(document, { dialect: "draft2020-12" })
  const node = validatorOfDocument.nodeAt("/components/schemas/Pet")
  const checked = node === undefined ? "no node" : validatorOfDocument.check(node, {})
  const examples = exampleValidator(document, { semantics: "native", version: "oas3_1" })
  const site = examples.validateSite("oas:Schema", document.components.schemas.Pet, ["components", "schemas", "Pet"], null)
  const sites = exampleSites(document, "oas3_1").map(({ kind, at, scope }) => ({ kind, at, scope }))
  const found = site.map((result) => ({ path: result.path, message: result.message }))
  return { standalone, checked, examples: found, sites }
}

const library = async (): Promise<unknown> => {
  const results = await lint({ text: JSON.stringify(document), source: "pets.json" }, { ruleset: "aspec:recommended" })
  return results.map((result) => `${result.code} ${result.severity} ${result.pointer}`)
}

process.stdout.write(
  `${JSON.stringify({ "@aspec/lint/rule": rule(), "@aspec/lint/kinds": kinds(), "@aspec/jv": jv(), "@aspec/lint": await library() }, null, 2)}\n`,
)
