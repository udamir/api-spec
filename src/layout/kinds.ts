/** Dependency-free file-kind helpers (safe to import from the merge driver bundle). */
import type { TreeFileKind } from './tree.ts';

/** Files that hold named Example Objects and may be referenced with a JSON Pointer (the only fragment references the tree allows). */
export function isExamplesFileKind(k: TreeFileKind | undefined): boolean { return k === 'operation-examples' || k === 'shared-examples'; }
