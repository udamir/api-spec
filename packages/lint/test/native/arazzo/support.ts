// Documents for the Arazzo rule tests: a minimal valid description with members replaced, and results as
// `<path> <message>` lines.

import type { NativeRuleSpec } from "../../../src/native/index.ts"
import { lintWith, type LintWithOptions } from "../support/lint-with.ts"

/** A minimal Arazzo description (JSON text) with the given members of the root replaced. */
export const doc = (members: Record<string, unknown> = {}, version = "1.0.1"): string =>
  JSON.stringify({
    arazzo: version,
    info: { title: "T", version: "1", description: "d" },
    sourceDescriptions: [{ name: "api", url: "api.yaml" }],
    workflows: [{ workflowId: "w", steps: [{ stepId: "s", operationId: "op" }] }],
    ...members,
  })

/** A description with one workflow `w` of these steps and members. */
export const flow = (steps: unknown[], members: Record<string, unknown> = {}, version = "1.0.1"): string =>
  doc({ workflows: [{ workflowId: "w", steps, ...members }] }, version)

/** The results of one rule as `<path> <message>` lines (the rule's own results only). */
export const lines = async (spec: NativeRuleSpec, text: string, options: LintWithOptions = {}): Promise<string[]> =>
  (await lintWith(spec, text, options)).filter((r) => r.code === spec.id).map((r) => `${r.path} ${r.message}`)

/** A large, deeply nested valid description: many workflows and steps, a deep payload and deep input schemas. */
export const large = (version = "1.1.0"): string => {
  let payload: unknown = { leaf: "$inputs.a" }
  let schema: unknown = { type: "string" }
  for (let i = 0; i < 400; i++) {
    payload = { [`k${i}`]: payload, list: [i] }
    schema = { type: "object", properties: { [`p${i}`]: schema } }
  }
  const workflows = Array.from({ length: 50 }, (_, w) => ({
    workflowId: `w${w}`,
    description: "d",
    inputs: schema,
    ...(w > 0 ? { dependsOn: [`w${w - 1}`] } : {}),
    steps: Array.from({ length: 20 }, (__, s) => ({
      stepId: `s${s}`,
      operationId: `$sourceDescriptions.api.op${s}`,
      parameters: [{ name: "p", in: "query", value: `$steps.s${s}.outputs.o` }],
      requestBody: { contentType: "application/json", payload },
      successCriteria: [{ condition: "$statusCode == 200 && ($response.body.count > 1 || !$response.body.empty)" }],
      onSuccess: [{ name: "next", type: "goto", stepId: `s${(s + 1) % 20}` }],
      outputs: { o: "$response.body#/id" },
    })),
    outputs: { last: "$steps.s19.outputs.o" },
  }))
  return JSON.stringify({
    arazzo: version,
    info: { title: "T", version: "1", description: "d" },
    sourceDescriptions: [{ name: "api", url: "api.yaml", type: "openapi" }],
    workflows,
  })
}
