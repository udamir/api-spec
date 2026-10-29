/**
 * Model rules ME-004 to ME-011 (EMD §3.6): the shape of entities, views and endpoint overrides. They run only on trees
 * that contain entity or view files (`isEntityTree`), so v1.8 trees never get ME findings. Messages are fixed
 * templates; API content goes to `actual`/`expected`.
 */
import { posix } from 'node:path';
import { canonicalJson, codePointCompare, isPlainObject } from '../../util/canon.ts';
import { childContext, elementContext, rootContextForKind } from '../../oas/context.ts';
import { reach, resolveTreeRef } from '../../graph/graph.ts';
import type { Finding, JsonPatchOp } from '../../report/types.ts';
import type { Tree, TreeFile } from '../../layout/tree.ts';
import type { RepoPath } from '../../store/store.ts';
import type { FixPlan, RuleContext, RuleDefinition } from '../registry.ts';
import { mk } from './util.ts';
import { entityIndex, type EntityIndex, type EntityInfo, type ViewSpec } from '../../entity/model.ts';
import { isEntityTree } from '../../workflow/elements.ts';

export const ME_TEMPLATES: Record<string, string> = {
  'ME-004:loosen': 'A view or override loosens a constraint of the entity field; allOf cannot loosen, so the keyword has no effect.',
  'ME-004:type-change': 'A view or override changes the type of an entity field.',
  'ME-005:duplicate-projection': 'Several endpoints use the same inline projection of an entity; a view would name it once.',
  'ME-006:payload-matches-view': 'A folder-local payload has the same fields as a view or the entity; it is a candidate for conversion.',
  'ME-007:required-excluded': 'A view requires a field it also excludes.',
  'ME-007:required-undefined': 'A view requires a field that neither the entity nor the view defines.',
  'ME-007:readonly-in-request': 'A view used in a request requires a readOnly field.',
  'ME-007:writeonly-in-response': 'A view used in a response requires a writeOnly field.',
  'ME-008:entity-required': 'An entity has a required list; required belongs to views.',
  'ME-008:entity-embeds': 'An entity references another entity or a view; entities hold relation IDs only.',
  'ME-008:direct-entity-ref': 'An operation or payload references an entity file directly instead of a view.',
  'ME-009:misplaced-false': 'A false schema appears outside a property of a view or override allOf member.',
  'ME-010:view-adds-field': 'A view adds a scalar field the entity does not have.',
  'ME-011:closed-unknown-field': 'A closed view keeps a field the entity does not define.',
};

type Make = Omit<Parameters<typeof mk>[1], 'rule' | 'level' | 'text'>;
const f = (tree: Tree, rule: string, level: 'E' | 'W' | 'I', i: Make): Finding => mk(tree, { rule, level, text: ME_TEMPLATES[`${rule}:${i.template}`] ?? `Rule ${rule} reported a finding.`, ...i });
const esc = (s: string) => s.replace(/~/g, '~0').replace(/\//g, '~1');

const memo = new WeakMap<Tree, EntityIndex>();
function idxOf(tree: Tree): EntityIndex {
  let i = memo.get(tree);
  if (!i) memo.set(tree, (i = entityIndex(tree)));
  return i;
}

function rule(id: string, title: string, level: 'E' | 'W' | 'I', evaluate: (ctx: RuleContext) => Finding[], extra: Partial<RuleDefinition> = {}): RuleDefinition {
  return {
    id, version: 1, family: 'ME' as RuleDefinition['family'], title, stage: 'deferred', level, configurable: level !== 'E', disableable: level !== 'E',
    dependsOn: ['IN-001', 'IN-002', 'IN-003', 'IN-004'], cacheScope: 'document',
    evaluate: (ctx) => (isEntityTree(ctx.tree) ? evaluate(ctx) : []), ...extra,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// overrides: views and endpoint projections `allOf: [{$ref: view|entity}, {properties…}]`

interface Override { file: RepoPath; pointer: string; entity: EntityInfo; members: { index: number; value: Record<string, unknown> }[]; target: RepoPath; holder?: string }

/** Inline projections in operations and payloads (not view files). */
function overrides(tree: Tree): Override[] {
  const idx = idxOf(tree);
  const out: Override[] = [];
  for (const file of [...tree.files.values()].sort((a, b) => codePointCompare(a.path, b.path))) {
    if (file.kind === 'entity-view' || file.kind === 'entity' || file.kind === 'entity-fragment' || file.value === undefined) continue;
    walkSchemas(file, (node, path) => {
      const all = node.allOf;
      if (!Array.isArray(all) || !isPlainObject(all[0]) || typeof all[0].$ref !== 'string') return;
      const to = resolveTreeRef(tree, file.path, all[0].$ref).to;
      if (!to) return;
      const ent = idx.entityByFile.get(to) ?? (idx.viewByFile.get(to)?.entity ? idx.entities.get(idx.viewByFile.get(to)!.entity!) : undefined);
      if (!ent) return;
      out.push({ file: file.path, pointer: '/' + path.map((p) => esc(String(p))).join('/'), entity: ent, members: all.slice(1).map((m, i) => ({ index: i + 1, value: m })).filter((m): m is { index: number; value: Record<string, unknown> } => isPlainObject(m.value)), target: to, ...(file.holder ? { holder: file.holder } : {}) });
    });
  }
  return out;
}

/** Visit every Schema-context object of a file with its path. */
function walkSchemas(file: TreeFile, visit: (node: Record<string, unknown>, path: (string | number)[]) => void): void {
  const walk = (v: unknown, ctx: string, path: (string | number)[]) => {
    if (ctx === 'Opaque') return;
    if (Array.isArray(v)) { v.forEach((x, i) => walk(x, elementContext(ctx, i, x), [...path, i])); return; }
    if (!isPlainObject(v)) return;
    if (ctx === 'Schema') visit(v, path);
    for (const [k, x] of Object.entries(v)) walk(x, childContext(ctx, k, x), [...path, k]);
  };
  walk(file.value, rootContextForKind(file.kind), []);
}

function resolveField(tree: Tree, ent: EntityInfo, field: string): Record<string, unknown> | undefined {
  const s = ent.fields[field];
  if (!isPlainObject(s)) return undefined;
  if (typeof s.$ref === 'string') {
    const to = resolveTreeRef(tree, ent.file, s.$ref).to;
    const v = to ? tree.file(to)?.value : undefined;
    return isPlainObject(v) ? { ...v, ...Object.fromEntries(Object.entries(s).filter(([k]) => k !== '$ref')) } : s;
  }
  return s;
}

const UPPER = ['maximum', 'exclusiveMaximum', 'maxLength', 'maxItems', 'maxProperties'];
const LOWER = ['minimum', 'exclusiveMinimum', 'minLength', 'minItems', 'minProperties'];

interface Loosening { keyword: string; kind: 'loosen' | 'type-change'; view: unknown; entity: unknown }

function loosenings(base: Record<string, unknown>, over: Record<string, unknown>): Loosening[] {
  const out: Loosening[] = [];
  if (over.type !== undefined && base.type !== undefined && canonicalJson(over.type) !== canonicalJson(base.type)) out.push({ keyword: 'type', kind: 'type-change', view: over.type, entity: base.type });
  for (const k of UPPER) if (typeof over[k] === 'number' && typeof base[k] === 'number' && (over[k] as number) > (base[k] as number)) out.push({ keyword: k, kind: 'loosen', view: over[k], entity: base[k] });
  for (const k of LOWER) if (typeof over[k] === 'number' && typeof base[k] === 'number' && (over[k] as number) < (base[k] as number)) out.push({ keyword: k, kind: 'loosen', view: over[k], entity: base[k] });
  if (Array.isArray(over.enum) && Array.isArray(base.enum)) {
    const allowed = new Set(base.enum.map((x) => canonicalJson(x)));
    if (over.enum.some((x) => !allowed.has(canonicalJson(x)))) out.push({ keyword: 'enum', kind: 'loosen', view: over.enum, entity: base.enum });
  }
  return out;
}

const ME_004: RuleDefinition = rule('ME-004', 'view-loosens', 'E', (ctx) => {
  const tree = ctx.tree;
  const idx = idxOf(tree);
  const out: Finding[] = [];
  const check = (file: RepoPath, memberPtr: string, ent: EntityInfo, props: Record<string, unknown>) => {
    for (const [field, over] of Object.entries(props).sort((a, b) => codePointCompare(a[0], b[0]))) {
      if (!isPlainObject(over) || !(field in ent.fields)) continue;
      const base = resolveField(tree, ent, field);
      if (!base) continue;
      for (const l of loosenings(base, over)) {
        const pointer = `${memberPtr}/properties/${esc(field)}/${l.keyword}`;
        const patch: JsonPatchOp[] | undefined = l.kind === 'loosen' ? [{ op: 'remove', path: pointer }] : undefined;
        out.push(f(tree, 'ME-004', 'E', {
          template: l.kind, file, pointer, actual: { field, keyword: l.keyword, view: l.view }, expected: { entity: l.entity },
          related: [{ file: ent.file, pointer: `/properties/${esc(field)}`, role: 'entity-field' }],
          fixability: patch ? 'safe' : 'manual', ...(patch ? { patch, fileSha256: tree.file(file)!.sha256 } : {}),
          action: patch ? 'Remove the keyword (it has no effect under allOf), or loosen the entity and tighten the other views.' : 'Fork the entity (aspec version --fork-entity) for a type change.',
          ...(patch ? { command: 'aspec fix --write --only ME-004' } : { command: 'aspec version --fork-entity' }),
        }));
      }
    }
  };
  for (const v of [...idx.views.values()].sort((a, b) => codePointCompare(a.file, b.file))) {
    const ent = v.entity ? idx.entities.get(v.entity) : undefined;
    const over = (tree.file(v.file)?.value as { allOf?: unknown[] } | undefined)?.allOf;
    if (!ent || !Array.isArray(over)) continue;
    over.forEach((m, i) => { if (i > 0 && isPlainObject(m) && isPlainObject(m.properties)) check(v.file, `/allOf/${i}`, ent, m.properties); });
  }
  for (const o of overrides(tree)) for (const m of o.members) if (isPlainObject(m.value.properties)) check(o.file, `${o.pointer}/allOf/${m.index}`, o.entity, m.value.properties);
  return out;
}, {
  fix: {
    fixability: 'safe', gate: 'preserve',
    plan(_ctx, findings): FixPlan[] {
      return findings.filter((x) => x.remediation.patch).map((x) => ({ resolves: [x.id], action: 'update', planned: [], edits: [{ kind: 'patch', file: x.location.file!, ops: x.remediation.patch! }] }));
    },
  },
});

const ME_005 = rule('ME-005', 'duplicate-projection', 'W', (ctx) => {
  const tree = ctx.tree;
  const groups = new Map<string, Override[]>();
  for (const o of overrides(tree)) {
    if (tree.file(o.file)?.kind !== 'operation') continue;
    const key = canonicalJson([o.target, o.members.map((m) => m.value)]);
    const l = groups.get(key) ?? [];
    l.push(o);
    groups.set(key, l);
  }
  const out: Finding[] = [];
  for (const g of groups.values()) {
    const ops = new Set(g.map((o) => o.file));
    if (ops.size < 2) continue;
    for (const o of g) out.push(f(tree, 'ME-005', 'W', {
      template: 'duplicate-projection', file: o.file, pointer: o.pointer, actual: { entity: o.entity.name, endpoints: ops.size },
      related: g.filter((x) => x !== o).map((x) => ({ file: x.file, pointer: x.pointer, role: 'same-projection' })),
      fixability: 'manual', action: 'Create a view for the projection and reference it from every endpoint.', command: `aspec new view ${o.entity.name} <name>`,
    }));
  }
  return out;
});

/** Effective field names of a view (EMD §3.3). */
export function viewFields(ent: EntityInfo, v: ViewSpec): string[] {
  const kept = v.closed ? Object.keys(v.tightened).concat(Object.keys(v.added), v.required) : Object.keys(ent.fields).filter((k) => !v.excluded.includes(k)).concat(Object.keys(v.added));
  return [...new Set(kept)].sort(codePointCompare);
}

const ME_006 = rule('ME-006', 'payload-is-projection', 'I', (ctx) => {
  const tree = ctx.tree;
  const idx = idxOf(tree);
  const cands: { name: string; file: RepoPath; fields: string }[] = [];
  for (const e of idx.entities.values()) {
    cands.push({ name: e.name, file: e.file, fields: canonicalJson(Object.keys(e.fields).sort(codePointCompare)) });
    for (const v of e.views.values()) cands.push({ name: v.name, file: v.file, fields: canonicalJson(viewFields(e, v)) });
  }
  const out: Finding[] = [];
  for (const file of tree.files.values()) {
    if (file.kind !== 'local-schema' || !isPlainObject(file.value) || !isPlainObject(file.value.properties)) continue;
    const names = Object.keys(file.value.properties).sort(codePointCompare);
    if (names.length < 2) continue;
    const key = canonicalJson(names);
    const hit = cands.find((c) => c.fields === key);
    if (hit) out.push(f(tree, 'ME-006', 'I', { template: 'payload-matches-view', file: file.path, pointer: '', actual: { fields: names }, expected: { view: hit.name }, related: [{ file: hit.file, pointer: '', role: 'view' }], fixability: 'manual', action: 'Consider referencing the view instead of the local payload.' }));
  }
  return out;
});

const ME_007 = rule('ME-007', 'view-required', 'E', (ctx) => {
  const tree = ctx.tree;
  const idx = idxOf(tree);
  const reached = reach(tree, ctx.graph);
  const out: Finding[] = [];
  for (const v of [...idx.views.values()].sort((a, b) => codePointCompare(a.file, b.file))) {
    const ent = v.entity ? idx.entities.get(v.entity) : undefined;
    if (!ent || v.malformed) continue;
    const uses = [...(reached.get(v.file) ?? [])].map((x) => x.slice(x.lastIndexOf(':') + 1));
    const inRequest = uses.some((u) => u === 'request' || u === 'callback-request');
    const inResponse = uses.some((u) => u !== 'request' && u !== 'callback-request' && u !== 'parameter');
    const reqPtr = '/allOf/1/required';
    for (const r of v.required) {
      const i = v.required.indexOf(r);
      const ptr = `${reqPtr}/${i}`;
      const rm: JsonPatchOp[] = [{ op: 'remove', path: ptr }];
      if (v.excluded.includes(r)) out.push(f(tree, 'ME-007', 'E', { template: 'required-excluded', file: v.file, pointer: ptr, actual: r, patch: rm, fileSha256: tree.file(v.file)!.sha256, fixability: 'conditional', action: 'Either keep the field in the view or stop requiring it.' }));
      else if (!(r in ent.fields) && !(r in v.added)) out.push(f(tree, 'ME-007', 'E', { template: 'required-undefined', file: v.file, pointer: ptr, actual: r, fixability: 'manual', action: 'Add the field to the entity or remove it from required.' }));
      else if (inRequest && ent.readOnly.includes(r)) out.push(f(tree, 'ME-007', 'E', { template: 'readonly-in-request', file: v.file, pointer: ptr, actual: r, fixability: 'manual', action: 'Use a separate request view that does not require server-generated fields.' }));
      else if (inResponse && ent.writeOnly.includes(r)) out.push(f(tree, 'ME-007', 'E', { template: 'writeonly-in-response', file: v.file, pointer: ptr, actual: r, fixability: 'manual', action: 'Use a separate response view that does not require write-only fields.' }));
    }
  }
  return out;
});

const ME_008 = rule('ME-008', 'entity-shape', 'E', (ctx) => {
  const tree = ctx.tree;
  const idx = idxOf(tree);
  const out: Finding[] = [];
  for (const e of [...idx.entities.values()].sort((a, b) => codePointCompare(a.file, b.file))) {
    const v = tree.file(e.file)?.value;
    if (isPlainObject(v) && v.required !== undefined) out.push(f(tree, 'ME-008', 'E', { template: 'entity-required', file: e.file, pointer: '/required', actual: v.required, fixability: 'manual', action: 'Move the required names into the views that need them.' }));
    for (const edge of ctx.graph.out.get(e.file) ?? []) {
      const k = edge.to ? tree.file(edge.to)?.kind : undefined;
      if (k === 'entity' || k === 'entity-view') out.push(f(tree, 'ME-008', 'E', { template: 'entity-embeds', file: e.file, pointer: edge.pointer, actual: edge.raw, fixability: 'manual', action: 'Hold the related entity by ID (x-aspec-relation) and embed its view in a view.' }));
    }
  }
  for (const edge of ctx.graph.edges) {
    const from = tree.file(edge.from);
    const to = edge.to ? tree.file(edge.to) : undefined;
    if (!from || !to || to.kind !== 'entity') continue;
    if (from.kind === 'entity' || from.kind === 'entity-view' || from.kind === 'entity-fragment' || from.kind === 'entity-examples') continue;
    // an inline projection (`allOf: [{$ref: entity}, override]`) is allowed outside model/: views are only for shared projections
    if (/\/allOf\/0\/\$ref$/.test(edge.pointer ?? '')) continue;
    const ent = idx.entityByFile.get(to.path);
    const views = ent ? [...ent.views.values()].sort((a, b) => codePointCompare(a.file, b.file)) : [];
    out.push(f(tree, 'ME-008', 'E', {
      template: 'direct-entity-ref', file: from.path, pointer: edge.pointer, actual: edge.raw, fixability: 'manual', action: 'Reference a view of the entity.',
      choices: views.map((x) => ({ label: x.name, patch: [{ op: 'replace' as const, path: edge.pointer, value: posix.relative(posix.dirname(from.path), x.file) }] })),
    }));
  }
  return out;
});

const SCHEMA_CONTAINERS = new Set(['properties', 'patternProperties', 'prefixItems', 'allOf', 'anyOf', 'oneOf', 'dependentSchemas', '$defs']);
const SCHEMA_SLOTS = new Set(['items', 'not', 'if', 'then', 'else', 'contains']);

const ME_009 = rule('ME-009', 'boolean-schema', 'E', (ctx) => {
  const tree = ctx.tree;
  const idx = idxOf(tree);
  const out: Finding[] = [];
  const isProjectionBase = (file: TreeFile, ref: unknown) => {
    if (typeof ref !== 'string') return false;
    const to = resolveTreeRef(tree, file.path, ref).to;
    return !!to && (idx.entityByFile.has(to) || idx.viewByFile.has(to));
  };
  for (const file of [...tree.files.values()].sort((a, b) => codePointCompare(a.path, b.path))) {
    if (file.value === undefined || file.kind === 'entity-examples') continue;
    const walk = (v: unknown, ctxName: string, path: (string | number)[], parents: unknown[]) => {
      if (ctxName === 'Opaque') return;
      if (v === false && ctxName === 'Schema' && path.length) {
        const key = path[path.length - 1];
        const container = path[path.length - 2];
        const isSlot = typeof key === 'string' && SCHEMA_SLOTS.has(key);
        const inContainer = typeof container === 'string' && SCHEMA_CONTAINERS.has(container) || (typeof key === 'number' && typeof container === 'string' && SCHEMA_CONTAINERS.has(container));
        if (!isSlot && !inContainer) return;
        // allowed: <…>/allOf/<i ≥ 1>/properties/<name> where allOf[0] references an entity or a view
        let ok = false;
        if (container === 'properties' && path.length >= 4 && path[path.length - 4] === 'allOf' && typeof path[path.length - 3] === 'number' && (path[path.length - 3] as number) >= 1) {
          const allOf = parents[parents.length - 3];
          ok = Array.isArray(allOf) && isPlainObject(allOf[0]) && isProjectionBase(file, allOf[0].$ref);
        }
        if (!ok) out.push(f(tree, 'ME-009', 'E', { template: 'misplaced-false', file: file.path, pointer: '/' + path.map((p) => esc(String(p))).join('/'), actual: false, fixability: 'manual', action: 'Use false only to exclude a property in a view or override allOf member.' }));
        return;
      }
      if (Array.isArray(v)) { v.forEach((x, i) => walk(x, elementContext(ctxName, i, x), [...path, i], [...parents, v])); return; }
      if (!isPlainObject(v)) return;
      for (const [k, x] of Object.entries(v)) walk(x, childContext(ctxName, k, x), [...path, k], [...parents, v]);
    };
    walk(file.value, rootContextForKind(file.kind), [], []);
  }
  return out;
});

const ME_010 = rule('ME-010', 'view-adds-field', 'W', (ctx) => {
  const tree = ctx.tree;
  const out: Finding[] = [];
  for (const v of [...idxOf(tree).views.values()].sort((a, b) => codePointCompare(a.file, b.file))) {
    for (const k of Object.keys(v.added).sort(codePointCompare)) {
      if (k in v.embedded) continue;
      out.push(f(tree, 'ME-010', 'W', { template: 'view-adds-field', file: v.file, pointer: `/allOf/1/properties/${esc(k)}`, actual: k, expected: { entity: v.entity ?? null }, fixability: 'manual', action: 'Add the field to the entity (and exclude it where it must not appear), or embed a related view.' }));
    }
  }
  return out;
});

const ME_011 = rule('ME-011', 'closed-view-field', 'E', (ctx) => {
  const tree = ctx.tree;
  const idx = idxOf(tree);
  const out: Finding[] = [];
  for (const v of [...idx.views.values()].sort((a, b) => codePointCompare(a.file, b.file))) {
    const ent = v.entity ? idx.entities.get(v.entity) : undefined;
    if (!ent || !v.closed) continue;
    for (const k of [...Object.keys(v.added), ...v.required].filter((x, i, a) => a.indexOf(x) === i).sort(codePointCompare)) {
      if (k in ent.fields || k in v.embedded) continue;
      out.push(f(tree, 'ME-011', 'E', { template: 'closed-unknown-field', file: v.file, pointer: `/allOf/1/properties/${esc(k)}`, actual: k, expected: { entity: ent.name }, fixability: 'manual', action: 'Add the field to the entity or remove it from the closed view.' }));
    }
  }
  return out;
});

export const MODEL_RULES: RuleDefinition[] = [ME_004, ME_005, ME_006, ME_007, ME_008, ME_009, ME_010, ME_011];
