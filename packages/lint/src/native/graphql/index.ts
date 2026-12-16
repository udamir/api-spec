// The native catalog's GraphQL schema rules: every rule of this folder, listed here for the registry.

import type { NativeRuleSpec } from "../catalog/types.ts"
import { deprecationReasonPresent } from "./descriptions/deprecation-reason-present.ts"
import { descriptionPresent } from "./descriptions/description-present.ts"
import { argumentNameCamel } from "./naming/argument-name-camel.ts"
import { enumValueUpper } from "./naming/enum-value-upper.ts"
import { fieldNameCamel } from "./naming/field-name-camel.ts"
import { fieldNoTypePrefix } from "./naming/field-no-type-prefix.ts"
import { inputTypeSuffix } from "./naming/input-type-suffix.ts"
import { rootTypesNamed } from "./naming/root-types-named.ts"
import { typeNamePascal } from "./naming/type-name-pascal.ts"
import { idFieldPresent } from "./reachability/id-field-present.ts"
import { typeReachable } from "./reachability/type-reachable.ts"
import { schemaValid } from "./validity/schema-valid.ts"

export const RULES: readonly NativeRuleSpec[] = [
  schemaValid,
  descriptionPresent,
  deprecationReasonPresent,
  typeNamePascal,
  fieldNameCamel,
  argumentNameCamel,
  enumValueUpper,
  inputTypeSuffix,
  fieldNoTypePrefix,
  typeReachable,
  rootTypesNamed,
  idFieldPresent,
]
