/**
 * Link `operationRef`s become `operationId`s (AD §8.3 step 5, §5.4): the tree names operations by id only. A link
 * whose `operationRef` is an internal pointer to a planned operation is rewritten; the rewrite is a typed planned change
 * (`conversion`, rule `operation-ref`) at the link's pointer, so the round-trip gate applies the same edit.
 */
import type { PlannedChange } from '../../compare/index.ts';
import { getString, objectFromEntries, type JsonObject } from '../../util/index.ts';
import type { PlannedEndpoint } from './endpoints.ts';
import { internalPointer } from './refs.ts';
import { ROOT, transformObject } from './walk.ts';

export const LINK_RULE = 'operation-ref';

/** Rewrites the `operationRef`s of the document that name a planned operation. */
export function convertLinks(
  doc: JsonObject,
  endpoints: readonly PlannedEndpoint[],
): { readonly doc: JsonObject; readonly changes: readonly PlannedChange[] } {
  const ids = new Map(endpoints.map((endpoint) => [endpoint.pointer, endpoint.operationId]));
  const changes: PlannedChange[] = [];
  const converted = transformObject(doc, ROOT, (node, context, pointer) => {
    const ref = context.kind === 'object' && context.type === 'Link' ? getString(node, 'operationRef') : undefined;
    const target = ref === undefined ? undefined : internalPointer(ref);
    const operationId = target === undefined ? undefined : ids.get(target);
    if (operationId === undefined) return node;
    const value = objectFromEntries([
      ...Object.entries(node).filter(([key]) => key !== 'operationRef'),
      ['operationId', operationId],
    ]);
    changes.push({ type: 'conversion', rule: LINK_RULE, pointer, value });
    return value;
  });
  return { doc: converted, changes };
}
