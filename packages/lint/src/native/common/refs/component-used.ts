// `component-used`: every reusable component is used somewhere: referenced from outside itself, or, for security
// schemes, named by a security requirement (OpenAPI Components Object: "Objects defined within the components object
// will have no effect on the API unless they are explicitly referenced from outside the components object"; the same
// holds for OpenAPI 2.0's definitions, parameters and responses and for AsyncAPI components).

import { fromPointer, toFragmentPointer, type JsonPath, type RuleContext } from "../../../core/index.ts"
import { defineNativeRule } from "../../catalog/define.ts"
import { unused } from "../../catalog/messages.ts"
import { onObjects } from "../support/visit.ts"
import { componentUsage, referenceSites } from "../../shared/references/index.ts"

interface State {
  root: unknown
  version: string
  /** The scheme names security requirements use. */
  readonly schemes: Set<string>
}

const OAS3 = ["schemas", "responses", "parameters", "examples", "requestBodies", "headers", "links", "callbacks"]
const BINDINGS = ["serverBindings", "channelBindings", "operationBindings", "messageBindings"]
const ASYNC2 = [
  "schemas",
  "messages",
  "parameters",
  "correlationIds",
  "operationTraits",
  "messageTraits",
  "servers",
  "channels",
  "serverVariables",
  ...BINDINGS,
]
const ASYNC3 = [
  "schemas",
  "servers",
  "channels",
  "operations",
  "messages",
  "securitySchemes",
  "serverVariables",
  "parameters",
  "correlationIds",
  "replies",
  "replyAddresses",
  "externalDocs",
  "tags",
  "operationTraits",
  "messageTraits",
  ...BINDINGS,
]

const inComponents = (names: readonly string[]): JsonPath[] => names.map((name) => ["components", name])

/** The component containers checked by references, by catalog version (AsyncAPI 3: the rest). */
const CONTAINERS: Readonly<Record<string, readonly JsonPath[]>> = {
  oas2: [["definitions"], ["parameters"], ["responses"]],
  oas3_0: inComponents(OAS3),
  oas3_1: inComponents([...OAS3, "pathItems"]),
  oas3_2: inComponents([...OAS3, "pathItems", "mediaTypes"]),
  async2: inComponents(ASYNC2),
}

/** The security schemes checked by the names of security requirements, by catalog version (AsyncAPI 3 refers). */
const SCHEMES: Readonly<Record<string, JsonPath>> = {
  oas2: ["securityDefinitions"],
  oas3_0: ["components", "securitySchemes"],
  oas3_1: ["components", "securitySchemes"],
  oas3_2: ["components", "securitySchemes"],
  async2: ["components", "securitySchemes"],
}

/** The scheme a requirement names: its name, or (OpenAPI 3.2) the last token of a URI reference's fragment. */
const schemeName = (name: string): string => {
  const hash = name.indexOf("#")
  return hash < 0 ? name : (fromPointer(name.slice(hash)).at(-1) ?? "")
}

const requirement = onObjects<State>((value, _node, ctx) => {
  for (const name of Object.keys(value)) ctx.state.schemes.add(schemeName(name))
})

const finalize = (ctx: RuleContext<State>): void => {
  const { root, version, schemes } = ctx.state
  const report = (path: JsonPath): void =>
    ctx.report({ message: unused("Component", toFragmentPointer(path)), at: path })
  const sites = referenceSites(root)
  for (const usage of componentUsage(root, CONTAINERS[version] ?? inComponents(ASYNC3), sites))
    if (usage.references === 0) report(usage.path)
  const declared = SCHEMES[version]
  if (declared === undefined) return
  for (const usage of componentUsage(root, [declared], sites))
    if (usage.references === 0 && !schemes.has(usage.name)) report(usage.path)
}

const document = (schemas: string): string =>
  `openapi: 3.1.0\ninfo: { title: t, version: '1' }\npaths:\n  /pets:\n    get:\n      responses:\n        '200':\n          description: ok\n          content: { application/json: { schema: { $ref: '#/components/schemas/Pet' } } }\ncomponents:\n  schemas:\n${schemas}`

export const componentUsed = defineNativeRule<State>({
  id: "component-used",
  category: "refs",
  families: ["openapi", "asyncapi"],
  recommended: true,
  summary: "Every reusable component is used",
  rule: {
    create: () => ({ root: undefined, version: "", schemes: new Set<string>() }),
    kinds: {
      Api(node, ctx) {
        ctx.state.root = node.value
        ctx.state.version = node.version
      },
      "oas:SecurityRequirement": requirement,
      "asyncapi:SecurityRequirement": requirement,
    },
    finalize,
  },
  examples: [
    {
      kind: "invalid",
      document: document("    Pet: { type: object }\n    Toy: { type: object }\n"),
      messages: ['Component "#/components/schemas/Toy" is not used'],
    },
    { kind: "valid", document: document("    Pet: { type: object }\n") },
  ],
})
