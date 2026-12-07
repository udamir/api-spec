// The native schema and example rules of stage C4c by canonical catalog id.

import { noIllogicalCompositionKeywords } from "./composition.ts"
import { documentSchema } from "./document-schema.ts"
import { duplicatedEntryInEnum, typedEnum } from "./enum.ts"
import { validMediaExample } from "./examples/media-examples.ts"
import { validSchemaExample } from "./examples/schema-examples.ts"
import { noExampleValueAndExternalValue } from "./example-object.ts"
import type { NativeRuleImplementation } from "./implementation.ts"
import { noMixedNumberRangeConstraints, noSchemaTypeMismatch, nullableTypeSibling } from "./keywords.ts"
import { requiredStringPropertyMissingMinLength, scalarPropertyMissingExample } from "./properties.ts"
import { noRequiredSchemaPropertiesUndefined } from "./required.ts"

export const schemaRules: Readonly<Record<string, NativeRuleImplementation>> = {
  "typed-enum": typedEnum,
  "duplicated-entry-in-enum": duplicatedEntryInEnum,
  "no-schema-type-mismatch": noSchemaTypeMismatch,
  "no-required-schema-properties-undefined": noRequiredSchemaPropertiesUndefined,
  "no-mixed-number-range-constraints": noMixedNumberRangeConstraints,
  "nullable-type-sibling": nullableTypeSibling,
  "required-string-property-missing-min-length": requiredStringPropertyMissingMinLength,
  "scalar-property-missing-example": scalarPropertyMissingExample,
  "no-example-value-and-externalValue": noExampleValueAndExternalValue,
  "valid-schema-example": validSchemaExample,
  "valid-media-example": validMediaExample,
  "no-illogical-composition-keywords": noIllogicalCompositionKeywords,
  "document-schema": documentSchema,
}
