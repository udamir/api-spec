// Records Redocly CLI 2.87.0's problems (the oracle, `REDOCLY_TELEMETRY=off`) for configurable rules on the Arazzo
// node types and the AsyncAPI binding types (stage C9): hand-written `redocly.yaml` files with `rule/…` definitions
// in `arazzo1Rules`, `async2Rules` and `async3Rules`, each linted on its documents.
//
//   node scripts/convert/redocly-arazzo-assertions.ts
//   → packages/fast-lint/test/fixtures/redocly-arazzo-assertions/cases.json

import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { runRedoclyChecked } from "./redocly-cli.ts"

const ROOT = resolve(import.meta.dirname, "../..")
const OUT = join(ROOT, "packages/fast-lint/test/fixtures/redocly-arazzo-assertions/cases.json")

const rule = (type: string, assertions: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
  subject: { type, ...extra },
  assertions,
  severity: "error",
})

const ARAZZO_RULES = {
  "rule/root": rule("Root", { required: ["components"] }),
  "rule/info": rule("Info", { required: ["summary"] }),
  "rule/sources": rule("SourceDescriptions", { minLength: 2 }),
  "rule/openapi-source": rule("OpenAPISourceDescription", { pattern: "^\\./" }, { property: "url" }),
  "rule/arazzo-source": rule("ArazzoSourceDescription", { casing: "camelCase" }, { property: "name" }),
  "rule/workflows": rule("Workflows", { maxLength: 1 }),
  "rule/workflow-id": rule("Workflow", { casing: "kebab-case" }, { property: "workflowId" }),
  "rule/steps": rule("Steps", { minLength: 2 }),
  "rule/step-description": rule("Step", { defined: true }, { property: "description" }),
  "rule/parameters": rule("Parameters", { maxLength: 1 }),
  "rule/parameter-in": rule("Parameter", { enum: ["query", "header"] }, { property: "in" }),
  "rule/reusable": rule("ReusableObject", { pattern: "^\\$components\\.parameters\\." }, { property: "reference" }),
  "rule/criterion": rule("CriterionObject", { notPattern: "== 500" }, { property: "condition" }),
  "rule/xpath": rule("XPathCriterion", { const: "xpath-30" }, { property: "version" }),
  "rule/success-action": rule("SuccessActionObject", { const: "end" }, { property: "type" }),
  "rule/failure-actions": rule("OnFailureActionList", { minLength: 1 }),
  "rule/failure-action": rule("FailureActionObject", { required: ["retryAfter"] }),
  "rule/outputs": rule("Outputs", { casing: "camelCase" }, { property: "id" }),
  "rule/outputs-keys": rule("Outputs", { mutuallyExclusive: ["id", "name"] }),
  "rule/request-body": rule("RequestBody", { required: ["contentType"] }),
  "rule/replacement": rule("Replacement", { pattern: "^/" }, { property: "target" }),
  "rule/x-operation": rule("ExtendedOperation", { enum: ["GET", "get"] }, { property: "method" }),
  "rule/x-security": rule("ExtendedSecurity", { required: ["schemeName"] }),
  "rule/components": rule("Components", { required: ["inputs"] }),
  "rule/named-parameters": rule("NamedParameters", { maxLength: 0 }),
  "rule/input-schema": rule("Schema", { required: ["description"] }),
  "rule/where-step": {
    subject: { type: "Step", property: "operationId" },
    where: [{ subject: { type: "Workflow", property: "workflowId" }, assertions: { const: "first" } }],
    assertions: { pattern: "^get" },
    severity: "error",
  },
  "rule/any-description": rule("any", { maxLength: 20 }, { property: "description" }),
}

const ARAZZO = `arazzo: 1.0.1
info:
  title: Assertions
  version: '1'
sourceDescriptions:
  - name: pet-store
    type: openapi
    url: https://example.com/petstore.yaml
  - name: flows
    type: arazzo
    url: ./flows.yaml
workflows:
  - workflowId: first
    description: A description that is far too long for the rule
    inputs:
      type: object
      properties:
        id:
          type: string
    parameters:
      - name: limit
        in: cookie
        value: 1
      - reference: $inputs.page
    steps:
      - stepId: list
        operationId: listPets
        successCriteria:
          - condition: $statusCode == 500
          - condition: //x
            context: $response.body
            type:
              type: xpath
              version: xpath-10
        onSuccess:
          - name: next
            type: goto
            stepId: create
        onFailure: []
        outputs:
          id: $response.body#/id
          name: $response.body#/name
      - stepId: create
        description: Creates
        operationId: createPet
        requestBody:
          payload: {}
          replacements:
            - target: name
              value: x
        onFailure:
          - name: retry
            type: retry
      - stepId: call
        x-operation:
          url: https://example.com
          method: POST
        x-security:
          - scheme:
              type: http
              scheme: bearer
            values:
              token: t
  - workflowId: Second_One
    steps:
      - stepId: only
        operationId: deletePet
components:
  parameters:
    page:
      name: page
      in: query
      value: 1
`

const BINDING_RULES = {
  "rule/http-server": rule("HttpServerBinding", { required: ["bindingVersion"] }),
  "rule/kafka-channel": rule("KafkaChannelBinding", { required: ["topic"] }),
  "rule/kafka-topic": rule("KafkaTopicConfiguration", { required: ["retention.ms"] }),
  "rule/amqp-operation": rule("AmqpOperationBinding", { required: ["ack"] }),
  "rule/http-message": rule("HttpMessageBinding", { required: ["statusCode"] }),
  "rule/server-bindings": rule("ServerBindings", { required: ["http"] }),
}

const ASYNC2 = `asyncapi: 2.6.0
info:
  title: Bindings
  version: '1'
servers:
  prod:
    url: example.com
    protocol: kafka
    bindings:
      http:
        bindingVersion: 0.1.0
      kafka: {}
  test:
    url: example.com
    protocol: http
    bindings:
      http: {}
channels:
  events:
    bindings:
      kafka:
        partitions: 2
        topicConfiguration:
          cleanup.policy: [delete]
    publish:
      bindings:
        amqp:
          expiration: 1
      message:
        bindings:
          http:
            headers:
              type: object
`

const ASYNC3 = `asyncapi: 3.0.0
info:
  title: Bindings
  version: '1'
servers:
  prod:
    host: example.com
    protocol: http
    bindings:
      http: {}
channels:
  events:
    bindings:
      kafka:
        topic: events
        topicConfiguration:
          retention.ms: 1000
operations:
  send:
    action: send
    channel:
      $ref: '#/channels/events'
    bindings:
      amqp:
        ack: true
`

interface CaseSpec {
  readonly id: string
  readonly config: Record<string, unknown>
  readonly documents: Readonly<Record<string, string>>
}

const CASES: readonly CaseSpec[] = [
  { id: "arazzo1", config: { arazzo1Rules: ARAZZO_RULES }, documents: { "arazzo.yaml": ARAZZO } },
  { id: "async2-bindings", config: { async2Rules: BINDING_RULES }, documents: { "asyncapi.yaml": ASYNC2 } },
  { id: "async3-bindings", config: { async3Rules: BINDING_RULES }, documents: { "asyncapi.yaml": ASYNC3 } },
]

const cases = CASES.map((spec) => {
  const dir = mkdtempSync(join(tmpdir(), "redocly-arazzo-assertions-"))
  const config = `${JSON.stringify({ extends: [], ...spec.config }, null, 2)}\n`
  for (const [name, text] of Object.entries(spec.documents)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true })
    writeFileSync(join(dir, name), text)
  }
  const { problems, failed } = runRedoclyChecked(dir, Object.keys(spec.documents), config)
  if (failed !== undefined) throw new Error(`${spec.id}: ${failed}`)
  return {
    id: spec.id,
    files: { "redocly.yaml": config, ...spec.documents },
    documents: Object.keys(spec.documents),
    problems,
    error: null,
  }
})

writeFileSync(OUT, `${JSON.stringify({ redocly: "2.87.0", cases }, null, 1)}\n`)
console.log(cases.map((item) => `${item.id}: ${item.problems.length}`).join(", "))
