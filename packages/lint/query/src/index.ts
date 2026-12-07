// Public API of @api-spec/lint-query: Spectral's JSONPath dialect (nimma 0.2.3 with its jsonpath-plus fallback), matched
// for many expressions in one walk, plus Spectral's `then.field` targets and message template expressions.

export { compileJsonPath, validateJsonPath } from "./expression.ts"
export { selectField } from "./field.ts"
export { toFieldPath } from "./field-path.ts"
export { ExpressionSyntaxError } from "./filter-parser.ts"
export { NeedsValue } from "./filter-compile.ts"
export { member as filterMember } from "./js-ops.ts"
export { JsonPathSyntaxError } from "./jsonpath-parser.ts"
export { QueryPlan, type PlanOptions } from "./plan.ts"
export { compileTemplateExpression } from "./template.ts"
export { certify, pathTreeOf, type Certified, type Uncertified } from "./tree.ts"
export type {
  Dialect,
  FieldTarget,
  FilterProgram,
  FilterScope,
  MatchHandler,
  PathExpression,
  RunOptions,
  RunStats,
  SliceSpec,
  Step,
} from "./types.ts"
