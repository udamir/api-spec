export { checkComposition, composeFindings, type ComposeReport, type Locate } from './findings.ts';
export {
  flattenedHierarchies,
  mergeDocument,
  type ComposeIssue,
  type Hierarchy,
  type MergedDocument,
} from './merge.ts';
export { filterByPosition, type PositionResult, type Variants } from './positions.ts';
export { dropExclusions, generatorForm, isExcluded, withoutProperties } from './projection.ts';
export { BD_RULES } from './rules.ts';
export {
  componentName,
  componentReference,
  mapSchema,
  mapSchemas,
  referencedComponents,
  type Direction,
  type SchemaSite,
  type SchemaVisitor,
} from './walk.ts';
