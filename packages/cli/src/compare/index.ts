export { firstDifference, pairCycleMembers, type PointerPair, type SourceDocs } from './difference.ts';
export {
  equalityGate,
  type DiffLocation,
  type DifferenceKind,
  type EqualityMode,
  type GateDifference,
  type GateInput,
  type GateResult,
} from './gate.ts';
export { NON_SCHEMA_COMPONENTS, buildModel, requirementText, type EffectiveModel, type SecurityFact } from './model.ts';
export { NodeFactory, childOf, materialize, type ModelEntry, type ModelNode, type SccTable } from './node.ts';
export {
  applyToDocument,
  applyToFacts,
  type ComponentKind,
  type NameFacts,
  type PlannedChange,
  type PlannedProblem,
} from './planned.ts';
export { mappingId, refId, schemaGraph, schemaRefs, type SchemaGraph } from './refs.ts';
export { SchemaBuilder, isFalseSchema, type DiscriminatorFact, type RefSiblingConflict } from './schema.ts';
