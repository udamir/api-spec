// The native implementations of the catalog's operations, responses, paths, parameters, spec, references and
// components rules (roadmap stage C4b), by canonical id: each is its tree-rule port (`./tree/port.ts`). The catalog's
// native provider creates each rule per setting.

import { COMPONENT_RULES } from "./tree/components.ts"
import { MIME_RULES } from "./tree/mime.ts"
import { OPERATION_CHECK_RULES, RESPONSE_4XX_RULES } from "./tree/operation-checks.ts"
import { OPERATION_RULES } from "./tree/operations.ts"
import { PARAMETER_RULES } from "./tree/parameters.ts"
import { PATH_PARAMS_RULES } from "./tree/path-params.ts"
import { PATH_RULES } from "./tree/paths.ts"
import { REFERENCE_RULES } from "./tree/references.ts"
import { RESPONSE_RULES } from "./tree/responses.ts"
import { SPEC_RULES } from "./tree/spec.ts"
import type { NativeRuleImplementation } from "./types.ts"

export const API_RULES: Readonly<Record<string, NativeRuleImplementation>> = {
  ...OPERATION_RULES,
  ...OPERATION_CHECK_RULES,
  ...RESPONSE_RULES,
  ...RESPONSE_4XX_RULES,
  ...MIME_RULES,
  ...PATH_RULES,
  ...PATH_PARAMS_RULES,
  ...PARAMETER_RULES,
  ...SPEC_RULES,
  ...REFERENCE_RULES,
  ...COMPONENT_RULES,
}

export type { NativeProfile, NativeRuleImplementation, NativeRuleRequest } from "./types.ts"
