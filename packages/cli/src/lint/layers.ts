/**
 * RV-012 `wrong-layer` (AD §6.4): a change is written in the layer that owns the node. The subset decided here exactly:
 * a keyword other than an annotation written next to a reference into `types/` (a value format, enum values or bounds
 * of a type-typed field): the value it constrains is the type's, which the type file owns (rule 2), and the tree reports
 * the result as SC-012. A change whose path continues into a reference target is RV-012 `enters-ref` (the engine
 * refuses it). Which layer's reach is the intended one (base schema, view or inline projection, rule 2) is a design
 * decision no rule can take, so it is not checked.
 */
import type { Tree } from '../layout/index.ts';
import { resolveReference } from '../revision/index.ts';
import {
  formatPointer,
  getAtPointer,
  getProp,
  isJsonObject,
  isString,
  parsePointer,
  type Json,
} from '../util/index.ts';
import { TYPE_SIBLINGS } from './stages/schemas.ts';

/** A node written in a tree file: the file and the file pointer (model files with the version key). */
export interface NodeAt {
  readonly file: string;
  readonly pointer: string;
}

/** Whether a keyword constrains the value (anything but an annotation a reference into `types/` may carry). */
function constrains(key: string | undefined): key is string {
  return key !== undefined && !TYPE_SIBLINGS.has(key) && !key.startsWith('x-');
}

/** The file a `$ref` member of a node names, when the node is an object with one that resolves. */
function referencedFile(from: string, node: Json | undefined): string | undefined {
  const ref = isJsonObject(node) ? getProp(node, '$ref') : undefined;
  const resolved = isString(ref) ? resolveReference(from, ref) : undefined;
  return resolved?.ok === true ? resolved.file : undefined;
}

/** The file that owns the node a change wrote at `at`, when it is another file than the change's; else `undefined`. */
export function wrongLayer(tree: Tree, at: NodeAt): string | undefined {
  const file = tree.files.get(at.file);
  const segments = parsePointer(at.pointer) ?? [];
  if (file === undefined || !constrains(segments.at(-1))) return undefined;
  const target = referencedFile(at.file, getAtPointer(file.value, formatPointer(segments.slice(0, -1))));
  return target !== undefined && tree.files.get(target)?.folder === 'types' ? target : undefined;
}
