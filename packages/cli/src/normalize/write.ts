/**
 * Canonical writing (AD §5.7): one serializer, one planner. Generated kinds carry the header (AD §4.4); authored kinds
 * (migration, manifest) do not. Authored files that exist are edited with comments kept (`editCanonical`).
 */
import type { RootKind } from '../oas/index.ts';
import type { Json } from '../util/index.ts';
import { editYaml, serializeYaml, type EditResult, type YamlEdit } from '../yaml/index.ts';
import { order, orderPlan } from './order.ts';

const GENERATED: ReadonlySet<RootKind> = new Set([
  'openapi',
  'endpoint',
  'schema-model',
  'example-model',
  'security-scheme',
  'endpoint-examples',
  'inventory',
]);

/** Whether files of this kind are generated (and so start with the header). */
export function isGeneratedKind(root: RootKind): boolean {
  return GENERATED.has(root);
}

/** Canonical bytes (as text) of a file of `root` kind holding `value`. */
export function writeCanonical(value: Json, root: RootKind): string {
  return serializeYaml(order(value, root), { header: isGeneratedKind(root) });
}

/** Edits an authored file in place, keeping comments, and puts the result in canonical form. */
export function editCanonical(text: string, edits: readonly YamlEdit[], root: RootKind): EditResult {
  return editYaml(text, edits, { order: (value) => orderPlan(value, root) });
}
