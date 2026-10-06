/**
 * Query parameters that name entity fields (E-37 TC-10, UC-28): a list operation whose success response reaches the views
 * of one entity may filter and sort by that entity's fields. This check (proposed ME-014, warning) reports
 * - a `sort` value (from `enum`, with an optional leading `-` for descending) that is not a field the response view exposes,
 * - a query parameter that is neither a paging/search parameter nor a field of the entity,
 * and lists the parameters it cannot check (a free-form `sort` string).
 */
import { codePointCompare, isPlainObject } from '../../util/canon.ts';
import { buildGraph } from '../../graph/graph.ts';
import type { Tree } from '../../layout/tree.ts';
import type { RepoPath } from '../../store/store.ts';
import { entityIndex } from '../model.ts';

export interface ParamFinding {
  rule: 'ME-014';
  operationId: string;
  file: RepoPath;
  parameter: string;
  kind: 'sort-value-not-a-field' | 'filter-not-a-field' | 'sort-unchecked';
  value?: string;
  entity: string;
}

/** Parameters every list may have (paging, free-text search, field selection), not entity fields. */
export const LIST_PARAMETERS = new Set(['limit', 'skip', 'offset', 'page', 'per_page', 'pageSize', 'cursor', 'search', 'q', 'fields', 'expand', 'sort', 'order', 'excludeDetails']);

export function checkListParameters(tree: Tree): ParamFinding[] {
  const idx = entityIndex(tree);
  const g = buildGraph(tree);
  const out: ParamFinding[] = [];
  for (const op of [...tree.operations.values()].sort((a, b) => codePointCompare(a.operationId, b.operationId))) {
    if (!op.file) continue;
    const v = tree.file(op.file)?.value;
    if (!isPlainObject(v) || !Array.isArray(v.parameters)) continue;
    // views reached from the success responses (directly or through an envelope)
    const reached = new Set<RepoPath>();
    const stack = g.edges.filter((e) => e.from === op.file && e.to && e.kind === 'schema-ref' && e.context.direction === 'response' && e.context.statusClass === 'success').map((e) => e.to!);
    while (stack.length) {
      const f = stack.pop()!;
      if (reached.has(f)) continue;
      reached.add(f);
      if (idx.viewByFile.has(f)) continue; // stop at the first view: embedded views are not filterable fields
      for (const t of g.targets(f)) stack.push(t);
    }
    const views = [...reached].map((f) => idx.viewByFile.get(f)).filter((x) => x !== undefined);
    const entities = [...new Set(views.map((x) => x.entity).filter((x): x is string => !!x))];
    if (entities.length !== 1) continue;
    const ent = idx.entities.get(entities[0]!)!;
    const exposed = new Set(Object.keys(ent.fields).filter((f) => views.some((x) => !x.excluded.includes(f))));
    for (const p of v.parameters) {
      if (!isPlainObject(p) || p.in !== 'query' || typeof p.name !== 'string') continue;
      const s = isPlainObject(p.schema) ? p.schema : {};
      if (p.name === 'sort') {
        const values = Array.isArray(s.enum) ? s.enum : isPlainObject(s.items) && Array.isArray(s.items.enum) ? s.items.enum : undefined;
        if (!values) { out.push({ rule: 'ME-014', operationId: op.operationId, file: op.file, parameter: 'sort', kind: 'sort-unchecked', entity: ent.name }); continue; }
        for (const x of values) {
          const f = String(x).replace(/^[-+]/, '');
          if (!exposed.has(f)) out.push({ rule: 'ME-014', operationId: op.operationId, file: op.file, parameter: 'sort', kind: 'sort-value-not-a-field', value: String(x), entity: ent.name });
        }
        continue;
      }
      if (LIST_PARAMETERS.has(p.name)) continue;
      if (!(p.name in ent.fields)) out.push({ rule: 'ME-014', operationId: op.operationId, file: op.file, parameter: p.name, kind: 'filter-not-a-field', entity: ent.name });
    }
  }
  return out;
}
