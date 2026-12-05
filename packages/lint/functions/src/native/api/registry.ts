// The native implementations of the catalog's operations, responses, paths, parameters, spec, references and
// components rules (roadmap stage C4b), by canonical id. The catalog's native provider creates each rule per setting.

import { AMBIGUOUS_PATH_RULES } from "./ambiguous-paths.ts"
import { COMPONENT_RULES } from "./components.ts"
import { MIME_RULES } from "./mime.ts"
import { NAME_UNIQUE_RULES } from "./name-unique.ts"
import { OPERATION_CHECK_RULES } from "./operation-checks.ts"
import { OPERATION_RULES } from "./operations.ts"
import { PARAMETER_RULES } from "./parameters.ts"
import { PATH_PARAMS_RULES } from "./path-params.ts"
import { PATH_RULES } from "./paths.ts"
import { REFERENCE_RULES } from "./references.ts"
import { RESPONSE_4XX_RULES } from "./responses-4xx.ts"
import { RESPONSE_RULES } from "./responses.ts"
import { SPEC_RULES } from "./spec.ts"
import { COMPONENT_PORTS } from "./tree/components.ts"
import { MIME_PORTS } from "./tree/mime.ts"
import { OPERATION_CHECK_PORTS } from "./tree/operation-checks.ts"
import { OPERATION_PORTS } from "./tree/operations.ts"
import { PARAMETER_PORTS } from "./tree/parameters.ts"
import { PATH_PARAMS_PORTS } from "./tree/path-params.ts"
import { PATH_PORTS } from "./tree/paths.ts"
import { REFERENCE_PORTS } from "./tree/references.ts"
import { RESPONSE_PORTS } from "./tree/responses.ts"
import { SPEC_PORTS } from "./tree/spec.ts"
import { ported, type Port } from "./tree/port.ts"
import type { NativeRuleImplementation } from "./types.ts"

/** The tree ports of the rules (stages T1 and T2), by canonical id. */
const PORTS: Readonly<Record<string, Port>> = {
  ...OPERATION_PORTS,
  ...OPERATION_CHECK_PORTS,
  ...PATH_PORTS,
  ...RESPONSE_PORTS,
  ...MIME_PORTS,
  ...PATH_PARAMS_PORTS,
  ...PARAMETER_PORTS,
  ...SPEC_PORTS,
  ...REFERENCE_PORTS,
  ...COMPONENT_PORTS,
}

const PORT_OF: ReadonlyMap<string, Port> = new Map(Object.entries(PORTS))

/** The collectors that handle Redocly's `x-webhooks` facet themselves (stage T2). */
const OWN_FACET: ReadonlySet<string> = new Set(["operation-operationId-unique"])

/** The implementations, each with its port when it has one. */
const withPorts = (
  rules: Readonly<Record<string, NativeRuleImplementation>>,
): Readonly<Record<string, NativeRuleImplementation>> =>
  Object.fromEntries(
    Object.entries(rules).map(([id, rule]) => {
      const port = PORT_OF.get(id)
      // every rule of the group has its port since stage T2 (`tree/ports.test.ts` checks each carries one)
      /* v8 ignore next */
      return [id, port === undefined ? rule : ported(rule, port, OWN_FACET.has(id))]
    }),
  )

export const API_RULES: Readonly<Record<string, NativeRuleImplementation>> = withPorts({
  ...OPERATION_RULES,
  ...OPERATION_CHECK_RULES,
  ...RESPONSE_RULES,
  ...RESPONSE_4XX_RULES,
  ...MIME_RULES,
  ...PATH_RULES,
  ...AMBIGUOUS_PATH_RULES,
  ...PATH_PARAMS_RULES,
  ...PARAMETER_RULES,
  ...SPEC_RULES,
  ...REFERENCE_RULES,
  ...COMPONENT_RULES,
  ...NAME_UNIQUE_RULES,
})

export type { NativeProfile, NativeRuleImplementation, NativeRuleRequest } from "./types.ts"
