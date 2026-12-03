export { closures, fileCycles, reach, stronglyConnected } from './analysis.ts';
export { directionFindings } from './direction.ts';
export {
  buildGraph,
  endpointUse,
  targetsOf,
  usersOf,
  type Edge,
  type EdgeKind,
  type EdgeTarget,
  type RefGraph,
  type ResolvedEdge,
  type UseContext,
  type UseDirection,
} from './graph.ts';
