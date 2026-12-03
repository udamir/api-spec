export { identityPath, type IdentityPath } from './identity.ts';
export {
  addNode,
  getNode,
  hasNode,
  removeNode,
  renameNode,
  updateNode,
  type Applied,
  type PathTarget,
} from './operations.ts';
export {
  isReference,
  pathSegments,
  resolveParent,
  resolvePath,
  type Located,
  type PathFailure,
  type PathFailureReason,
  type Resolution,
  type Walked,
} from './resolve.ts';
export {
  addressingOf,
  formatSelector,
  matchesSelector,
  parseSelector,
  selectorFor,
  selectorText,
  type Addressing,
  type Selector,
} from './selector.ts';
