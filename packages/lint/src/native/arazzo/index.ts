// The native catalog's Arazzo 1.0 and 1.1 rules: every rule of this folder, listed here for the registry.

import type { NativeRuleSpec } from "../catalog/types.ts"
import { criterionValid } from "./expressions/criterion-valid.ts"
import { runtimeExpressionValid } from "./expressions/runtime-expression-valid.ts"
import { sourceDescriptionNameUnique } from "./sources/source-description-name-unique.ts"
import { sourceDescriptionNameValid } from "./sources/source-description-name-valid.ts"
import { stepOperationResolvable } from "./sources/step-operation-resolvable.ts"
import { parameterInRequired } from "./steps/parameter-in-required.ts"
import { stepIdUnique } from "./steps/step-id-unique.ts"
import { stepTargetExactlyOne } from "./steps/step-target-exactly-one.ts"
import { componentUsed } from "./structure/component-used.ts"
import { documentStructure } from "./structure/document-structure.ts"
import { infoDescription } from "./structure/info-description.ts"
import { actionTargetDeclared } from "./workflows/action-target-declared.ts"
import { dependsOnDeclared } from "./workflows/depends-on-declared.ts"
import { outputNameValid } from "./workflows/output-name-valid.ts"
import { workflowIdUnique } from "./workflows/workflow-id-unique.ts"

export const RULES: readonly NativeRuleSpec[] = [
  actionTargetDeclared,
  componentUsed,
  criterionValid,
  dependsOnDeclared,
  documentStructure,
  infoDescription,
  outputNameValid,
  parameterInRequired,
  runtimeExpressionValid,
  sourceDescriptionNameUnique,
  sourceDescriptionNameValid,
  stepIdUnique,
  stepOperationResolvable,
  stepTargetExactlyOne,
  workflowIdUnique,
]
