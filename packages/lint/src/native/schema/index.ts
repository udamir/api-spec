// The native catalog's schema rules for every schema position of OpenAPI and AsyncAPI documents: every rule of this
// folder, listed here for the registry.

import type { NativeRuleSpec } from "../catalog/types.ts"
import { discriminatorPropertyRequired } from "./composition/discriminator-required.ts"
import { schemaRequiredDeclared } from "./composition/required-declared.ts"
import { schemaCompositionSatisfiable } from "./composition/satisfiable.ts"
import { schemaKeywordsMatchType } from "./keywords/match-type.ts"
import { schemaRangeConsistent } from "./keywords/range-consistent.ts"
import { schemaValid } from "./validity/valid.ts"
import { schemaEnumMatchesType } from "./values/enum-matches-type.ts"
import { schemaEnumUnique } from "./values/enum-unique.ts"

export const RULES: readonly NativeRuleSpec[] = [
  schemaValid,
  schemaKeywordsMatchType,
  schemaRangeConsistent,
  schemaEnumMatchesType,
  schemaEnumUnique,
  schemaRequiredDeclared,
  schemaCompositionSatisfiable,
  discriminatorPropertyRequired,
]
