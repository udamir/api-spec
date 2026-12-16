// The JSONPath dialect of `given` expressions, read by the JSONPath library the rulesets' own tool documents
// (`jsonpath-plus`): an expression becomes its list of path segments (`..` for recursive descent, `*`, member names,
// comma-joined unions, `?(…)` filters, `~` for property names), which `../paths` lowers to path patterns.

import { JSONPath } from "jsonpath-plus"

/** The segments of a JSONPath expression (the library reads any text, leniently). */
export const pathSegments = (expression: string): string[] => JSONPath.toPathArray(expression).slice()
