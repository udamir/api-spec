// Tree ports of the specification rules of OpenAPI 3.x (`../spec.ts`; stage T1): `spec-components-invalid-map-name`
// (the component maps, reported where each component is defined) and the checks of each object of their kinds once.

import { defineRule } from "@aspec/lint-core"
import {
  additionalOperationsBody,
  defaultMappingBody,
  encodingBody,
  exampleValuesBody,
  invalidMapNames,
  tagParentsBody,
  xmlBody,
  type OnceCheck,
} from "../spec.ts"
import type { NativeRuleRequest } from "../types.ts"
import { rootOf } from "./nav.ts"
import type { Port } from "./port.ts"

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

export const SPEC_PORTS: Readonly<Record<string, Port>> = {
  "spec-components-invalid-map-name": mapNames,
  "spec-no-invalid-xml-combinations": onceCheck("spec-no-invalid-xml-combinations", xmlBody),
  "spec-discriminator-defaultMapping": onceCheck("spec-discriminator-defaultMapping", defaultMappingBody),
  "spec-no-invalid-additionalOperations": onceCheck("spec-no-invalid-additionalOperations", additionalOperationsBody),
  "spec-no-invalid-encoding-combinations": onceCheck("spec-no-invalid-encoding-combinations", encodingBody),
  "spec-no-invalid-tag-parents": onceCheck("spec-no-invalid-tag-parents", tagParentsBody),
  "spec-example-values": onceCheck("spec-example-values", exampleValuesBody),
}
