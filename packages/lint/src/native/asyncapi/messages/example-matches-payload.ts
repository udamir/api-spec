// `message-example-matches-payload`: each example of a message matches the message's payload and headers schemas
// (AsyncAPI 2.x and 3.x § Message Example Object: "payload ... MUST validate against the payload schema", "headers ...
// MUST validate against the headers schema"). The example engine of `@api-spec/jv` reads the examples and validates
// them; a payload whose schema format is not a JSON Schema dialect (Avro, RAML, protobuf, …) is skipped, not reported,
// and so is an example whose schema does not compile.

import { getPath, isPlainObject, type JsonPath } from "../../../core/index.ts"
import type { ExampleResult } from "@api-spec/jv/examples"
import { defineNativeRule } from "../../catalog/define.ts"
import { quote } from "../../catalog/messages.ts"
import { exampleProblems, reportExampleProblems } from "../../shared/examples/index.ts"

/** The engine's detail of a problem, without its own leading clause (`Example does not match the schema: `). */
const reason = (message: string): string => {
  const colon = message.indexOf(": ")
  return colon === -1 ? message : message.slice(colon + 2)
}

/** The example a problem is in (its `name`, else its index) and the member it checks; undefined outside an example. */
const exampleOf = (
  message: unknown,
  at: JsonPath,
  problem: JsonPath,
): { readonly name: string; readonly member: string } | undefined => {
  const index = problem[at.length + 1]
  const member = problem[at.length + 2]
  const examples = getPath(message, ["examples"])
  if (problem[at.length] !== "examples" || typeof index !== "number" || !Array.isArray(examples)) return undefined
  const example: unknown = examples[index]
  const name = isPlainObject(example) ? example["name"] : undefined
  return {
    name: typeof name === "string" ? quote(name) : String(index),
    member: member === "headers" ? "headers" : "payload",
  }
}

/**
 * The rule's message for a problem of the message's examples: the example, the member and the engine's detail; the
 * engine's own message for a problem outside the examples.
 */
export const exampleMessage = (message: unknown, at: JsonPath, problem: ExampleResult): string => {
  const example = exampleOf(message, at, problem.path)
  if (example === undefined) return problem.message
  return `Example ${example.name} does not match the message ${example.member}: ${reason(problem.message)}`
}

export const messageExampleMatchesPayload = defineNativeRule({
  id: "message-example-matches-payload",
  category: "spec",
  families: ["asyncapi"],
  recommended: true,
  summary: "Message examples match the message payload and headers",
  rule: {
    kinds: ["asyncapi:Message"],
    visit(node, ctx) {
      // a schema that does not compile is the schema rules' finding, not an example's
      const problems = exampleProblems(node, ctx).filter((problem) => problem.kind === "invalid")
      const at = node.writtenPath
      reportExampleProblems(ctx, problems, (problem) => exampleMessage(node.value, at, problem))
    },
  },
  examples: [
    {
      kind: "invalid",
      document:
        "asyncapi: 2.6.0\ninfo: { title: t, version: '1' }\nchannels:\n  users:\n    publish:\n      message:\n        payload: { type: object, properties: { id: { type: integer } } }\n        examples:\n          - name: signedUp\n            payload: { id: abc }\n",
      messages: ['Example "signedUp" does not match the message payload: "id" property type must be integer'],
    },
    {
      kind: "valid",
      document:
        "asyncapi: 3.0.0\ninfo: { title: t, version: '1' }\nchannels:\n  users:\n    address: users\n    messages:\n      signedUp:\n        payload: { type: object, properties: { id: { type: integer } } }\n        examples:\n          - payload: { id: 1 }\n",
    },
  ],
})
