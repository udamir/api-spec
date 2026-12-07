// Specification rules of OpenAPI 3.x (C4b, Redocly's `spec-*` rules; natively Redocly's predicates):
// `spec-components-invalid-map-name` (the component maps, reported where each component is defined) and the checks of
// each object of their kinds once (`../spec.ts`). Redocly 2.87.0 `rules/oas3/spec-*.ts` (MIT, see NOTICE).

import { defineRule } from "../../../../core/index.ts"
import {
  additionalOperationsCheck,
  defaultMappingCheck,
  encodingCheck,
  exampleValuesCheck,
  invalidMapNames,
  tagParentsCheck,
  xmlCheck,
  type OnceCheck,
} from "../spec.ts"
import type { NativeRuleImplementation, NativeRuleRequest } from "../types.ts"
import { rootOf } from "./nav.ts"
import { implementation, type Port } from "./port.ts"

const mapNames: Port = (request) =>
  defineRule({
    id: "spec-components-invalid-map-name",
    severity: "warn",
    once: false,
    kinds: ["oas:Components"],
    visit: (node, ctx) =>
      invalidMapNames(request, node, rootOf(node), (message, at) => ctx.report({ message, at, onKey: true })),
  })

const onceCheck =
  (id: string, body: (request: NativeRuleRequest) => OnceCheck): Port =>
  (request) => {
    const { on, visit } = body(request)
    return defineRule({ id, severity: "warn", kinds: on, visit: (node, ctx) => visit(node, ctx, () => rootOf(node)) })
  }

/** A rule whose id is its page under Redocly's documentation. */
const rule = (id: string, port: Port): NativeRuleImplementation => implementation(id, id, port)

/** A rule checking each object of its kinds once. */
const onceRule = (id: string, check: (request: NativeRuleRequest) => OnceCheck): NativeRuleImplementation =>
  rule(id, onceCheck(id, check))

export const SPEC_RULES: Readonly<Record<string, NativeRuleImplementation>> = {
  "spec-components-invalid-map-name": rule("spec-components-invalid-map-name", mapNames),
  "spec-no-invalid-xml-combinations": onceRule("spec-no-invalid-xml-combinations", xmlCheck),
  "spec-discriminator-defaultMapping": onceRule("spec-discriminator-defaultMapping", defaultMappingCheck),
  "spec-no-invalid-additionalOperations": onceRule("spec-no-invalid-additionalOperations", additionalOperationsCheck),
  "spec-no-invalid-encoding-combinations": onceRule("spec-no-invalid-encoding-combinations", encodingCheck),
  "spec-no-invalid-tag-parents": onceRule("spec-no-invalid-tag-parents", tagParentsCheck),
  "spec-example-values": onceRule("spec-example-values", exampleValuesCheck),
}
