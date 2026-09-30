/** Reference-graph rules: RF-001, RF-002, TR-006, IS-001, IS-009, SC-012, IS-004. */
import { isPlainObject, pointerOf } from '../../util/canon.ts';
import { SIBLING_ALLOWED } from '../../oas/tables.ts';
import { reach, type Edge, type UseClass } from '../../graph/graph.ts';
import { relativeRef } from '../../graph/relocate.ts';
import type { Context, Finding } from '../../report/types.ts';
import type { FixPlan, RuleDefinition } from '../registry.ts';
import { copyClosurePlan } from '../../scaffold/copy.ts';
import { eachSchema, mk, valueAt } from './util.ts';

const PARSE = ['IN-001', 'IN-002', 'IN-003', 'IN-004'];
const REF_KINDS = new Set(['schema-ref', 'other-ref', 'example-ref', 'discriminator-mapping', 'example-binding']);

function ctxOf(e: Edge): Context | undefined {
  if (!e.context.operationId) return undefined;
  const d = e.context.direction;
  return { operationId: e.context.operationId, direction: d === 'none' ? 'none' : d, ...(e.context.status ? { status: e.context.status } : {}), ...(e.context.mediaType ? { mediaType: e.context.mediaType } : {}) };
}

export const RF_001: RuleDefinition = {
  id: 'RF-001', version: 1, family: 'RF', title: 'local-boundary', stage: 'graph', level: 'E', configurable: false, disableable: false, mandatory: true,
  dependsOn: PARSE, cacheScope: 'document',
  evaluate: (ctx) => ctx.graph.edges.filter((e) => e.error === 'boundary').map((e) => mk(ctx.tree, {
    rule: 'RF-001', level: 'E', file: e.from, pointer: e.pointer, template: 'boundary', actual: e.raw, context: ctxOf(e),
    action: 'Reference a file inside the tree with a relative path.',
  })),
};

export const RF_002: RuleDefinition = {
  id: 'RF-002', version: 1, family: 'RF', title: 'target-exists', stage: 'graph', level: 'E', configurable: false, disableable: false, mandatory: true,
  dependsOn: PARSE, cacheScope: 'document',
  evaluate: (ctx) => ctx.graph.edges.filter((e) => e.error === 'missing' && REF_KINDS.has(e.kind)).map((e) => mk(ctx.tree, {
    rule: 'RF-002', level: 'E', file: e.from, pointer: e.pointer, template: 'target-missing', actual: e.raw, context: ctxOf(e),
    action: 'Create the missing file or correct the reference.',
  })),
};

/** TR-006: fragment references, absolute paths, `$defs` and `operationRef` (HLD §2.3). */
export const TR_006: RuleDefinition = {
  id: 'TR-006', version: 1, family: 'TR', title: 'fragment-ref-form', stage: 'graph', level: 'N', configurable: false, disableable: false,
  dependsOn: PARSE, cacheScope: 'document',
  evaluate(ctx) {
    const out: Finding[] = [];
    const t = ctx.tree;
    for (const e of ctx.graph.edges) {
      if (e.error !== 'fragment' && e.error !== 'absolute') continue;
      const src = t.file(e.from)!;
      let target: string | undefined;
      const m = /^#\/components\/schemas\/([^/]+)$/.exec(e.raw);
      if (m) target = t.schemas.get(decodeURIComponent(m[1]!))?.file;
      else if (e.raw === '#' && src.name && t.schemaByFile.has(e.from)) target = e.from;
      else if (e.error === 'absolute' && e.raw.startsWith('/') && !e.raw.includes('#')) {
        const p = t.repo(e.raw.slice(1));
        if (t.file(p)) target = p;
      }
      if (target) {
        const nr = relativeRef(e.from, target);
        out.push(mk(t, {
          rule: 'TR-006', level: 'N', file: e.from, pointer: e.pointer, template: 'ref-spelling', actual: e.raw, expected: nr, context: ctxOf(e),
          fixability: 'safe', action: 'Rewrite the reference as a relative whole-file reference.',
          patch: [{ op: 'test', path: e.pointer, value: e.raw }, { op: 'replace', path: e.pointer, value: nr }], fileSha256: src.sha256,
          command: 'apicli fix --write --only TR-006',
        }));
      } else {
        out.push(mk(t, {
          rule: 'TR-006', level: 'N', file: e.from, pointer: e.pointer, template: 'ref-fragment', actual: e.raw, context: ctxOf(e),
          fixability: 'conditional', action: 'Promote the fragment target to its own local schema file and reference the file.',
        }));
      }
    }
    for (const f of t.files.values()) {
      if (f.value === undefined) continue;
      if (t.schemaByFile.has(f.path) || f.kind === 'operation') {
        eachSchema(f.value, f.kind === 'operation' ? 'Operation' : 'Schema', (node, path) => {
          if ('$defs' in node) out.push(mk(t, { rule: 'TR-006', level: 'N', file: f.path, pointer: pointerOf([...path, '$defs']), template: 'defs', fixability: 'conditional', action: 'Promote each $defs entry to its own local schema file.' }));
        });
      }
      if (f.kind === 'operation') {
        const walkLinks = (v: unknown, path: (string | number)[]) => {
          if (Array.isArray(v)) { v.forEach((x, i) => walkLinks(x, [...path, i])); return; }
          if (!isPlainObject(v)) return;
          if (path[path.length - 2] === 'links' && typeof v.operationRef === 'string') {
            out.push(mk(t, { rule: 'TR-006', level: 'N', file: f.path, pointer: pointerOf([...path, 'operationRef']), template: 'operation-ref', actual: v.operationRef, fixability: 'conditional', action: 'Replace operationRef with the target operationId.' }));
          }
          for (const [k, x] of Object.entries(v)) walkLinks(x, [...path, k]);
        };
        walkLinks(f.value, []);
      }
    }
    return out;
  },
  fix: {
    fixability: 'safe', gate: 'preserve',
    plan: (_ctx, findings) => findings.filter((f) => f.remediation.fixability === 'safe' && f.remediation.patch).map((f) => ({
      resolves: [f.id], action: 'update' as const, planned: [], edits: [{ kind: 'patch' as const, file: f.location.file!, ops: f.remediation.patch! }],
    })),
  },
};

export const IS_001: RuleDefinition = {
  id: 'IS-001', version: 1, family: 'IS', title: 'cross-operation-ref', stage: 'graph', level: 'E', configurable: false, disableable: false,
  dependsOn: PARSE, cacheScope: 'document',
  evaluate(ctx) {
    const out: Finding[] = [];
    for (const e of ctx.graph.edges) {
      if (!e.to || !REF_KINDS.has(e.kind)) continue;
      // holder = operationId (folders layout) or resource folder (paths layout, HLD 1.10)
      const a = ctx.tree.file(e.from)?.holder;
      const b = ctx.tree.file(e.to)?.holder;
      if (!a || !b || a === b) continue;
      out.push(mk(ctx.tree, {
        rule: 'IS-001', level: 'E', file: e.from, pointer: e.pointer, template: 'cross-operation', actual: e.raw, context: ctxOf(e),
        related: [{ file: e.to, role: 'target' }], fixability: 'conditional',
        action: 'Copy the target closure into this operation, linked to the target as origin.',
        command: 'apicli fix --write --only IS-001',
        preconditions: ['the target closure has no name collision after renaming with this operation prefix'],
      }));
    }
    return out;
  },
  fix: {
    fixability: 'conditional', optIn: true, gate: 'planned',
    plan(ctx, findings) {
      const plans: FixPlan[] = [];
      for (const f of findings) {
        const target = f.related?.[0]?.file;
        const from = f.location.file;
        const op = from ? ctx.tree.file(from)?.operationId : undefined;
        if (!target || !from || !op) continue;
        const cp = copyClosurePlan(ctx.tree, ctx.graph, ctx.links, target, op);
        if (!cp.ok) continue;
        // point the offending reference at the new copy
        const newTarget = cp.renamed.get(target)!;
        const nr = relativeRef(from, newTarget);
        plans.push({
          resolves: [f.id], action: 'create', planned: cp.planned, newNames: cp.newNames,
          edits: [...cp.edits, { kind: 'patch', file: from, ops: [{ op: 'replace', path: f.location.pointer!, value: nr }] }],
        });
      }
      return plans;
    },
  },
};

const BAD_ERROR_USE = new Set<UseClass>(['request', 'parameter', 'success', 'callback-request', 'callback-success']);
const DIRECTION: Record<string, Context['direction']> = { request: 'request', parameter: 'parameter', success: 'response', 'callback-request': 'callback', 'callback-success': 'callback' };

export const IS_009: RuleDefinition = {
  id: 'IS-009', version: 1, family: 'IS', title: 'error-model-use', stage: 'graph', level: 'E', configurable: false, disableable: false,
  dependsOn: [...PARSE, 'RF-002'], cacheScope: 'document',
  evaluate(ctx) {
    const out: Finding[] = [];
    const r = reach(ctx.tree, ctx.graph);
    for (const e of ctx.graph.edges) {
      if (!e.to || (e.kind !== 'schema-ref' && e.kind !== 'discriminator-mapping')) continue;
      if (ctx.tree.file(e.to)?.kind !== 'shared-error') continue;
      const from = ctx.tree.file(e.from)!;
      if (from.kind === 'shared-error' || from.kind === 'export' || from.kind === 'shared-exception') continue;
      const uses: string[] = [];
      if (from.kind === 'operation') {
        const u = e.context.operationId ? useClassOfEdge(e) : undefined;
        if (u) uses.push(`${e.context.operationId}:${u}`);
      } else uses.push(...(r.get(e.from) ?? []));
      for (const key of [...new Set(uses)].sort()) {
        const i = key.lastIndexOf(':');
        const opId = key.slice(0, i);
        const uc = key.slice(i + 1) as UseClass;
        if (!BAD_ERROR_USE.has(uc)) continue;
        out.push(mk(ctx.tree, {
          rule: 'IS-009', level: 'E', file: e.from, pointer: e.pointer, template: 'error-model-use', vars: { use: uc },
          context: { operationId: opId, direction: DIRECTION[uc] ?? 'none' }, actual: uc, expected: 'error',
          related: [{ file: e.to, role: 'error-model' }],
          action: 'Use a local copy linked to the error model with copy-of, or split the model.',
        }));
      }
    }
    return out;
  },
};

function useClassOfEdge(e: Edge): UseClass | undefined {
  const c = e.context;
  const pre = c.inCallback ? 'callback-' : '';
  if (c.direction === 'request') return (pre + 'request') as UseClass;
  if (c.direction === 'parameter') return c.inCallback ? 'callback-request' : 'parameter';
  if (c.direction === 'response' || c.direction === 'header') return (pre + (c.statusClass ?? 'success')) as UseClass;
  return undefined;
}

const SHARED_SCALAR_KINDS = new Set(['shared-type', 'shared-enum', 'shared-error']);

export const SC_012: RuleDefinition = {
  id: 'SC-012', version: 1, family: 'SC', title: 'ref-sibling-constraint', stage: 'graph', level: 'E', configurable: false, disableable: false,
  dependsOn: PARSE, cacheScope: 'closure',
  appliesTo: (f) => f.value !== undefined && (f.kind === 'operation' || f.kind === 'local-schema' || f.kind === 'shared-error' || f.kind === 'export' || f.kind === 'shared-exception'),
  evaluateFile(ctx, f) {
    const out: Finding[] = [];
    for (const e of ctx.graph.out.get(f.path) ?? []) {
      if (e.kind !== 'schema-ref' || !e.to) continue;
      const tk = ctx.tree.file(e.to)?.kind;
      if (!tk || !SHARED_SCALAR_KINDS.has(tk)) continue;
      const node = valueAt(f.value, e.path.slice(0, -1));
      if (!isPlainObject(node)) continue;
      for (const k of Object.keys(node)) {
        if (k === '$ref' || k.startsWith('x-') || SIBLING_ALLOWED.has(k)) continue;
        out.push(mk(ctx.tree, {
          rule: 'SC-012', level: 'E', file: f.path, pointer: pointerOf([...e.path.slice(0, -1), k]), template: 'ref-sibling', context: ctxOf(e),
          actual: { keyword: k, value: node[k] }, related: [{ file: e.to, role: 'shared-target' }],
          action: 'Use a local schema linked to the shared file with derived-from, or a new simple type, that states the whole constraint.',
        }));
      }
    }
    return out;
  },
};

export const IS_004: RuleDefinition = {
  id: 'IS-004', version: 1, family: 'IS', title: 'sharing-exception', stage: 'graph', level: 'E', configurable: false, disableable: false,
  dependsOn: [], cacheScope: 'document',
  evaluate(ctx) {
    const out: Finding[] = [];
    const day = ctx.asOf.slice(0, 10);
    ctx.tree.manifest.sharing.exceptions.forEach((x, i) => {
      const pointer = pointerOf(['sharing', 'exceptions', i]);
      const file = ctx.tree.manifestPath;
      if (x.expires < day) out.push(mk(ctx.tree, { rule: 'IS-004', level: 'E', file, pointer, template: 'exception-expired', actual: x.expires, expected: `>= ${day}`, action: 'Copy the schema into its operations, then remove the exception.' }));
      else out.push(mk(ctx.tree, { rule: 'IS-004', level: 'I', file, pointer, template: 'exception-in-use', actual: x.expires, action: 'None; the exception is reported while it is in use.' }));
    });
    return out;
  },
};

export const GRAPH_RULES: RuleDefinition[] = [RF_001, RF_002, TR_006, IS_001, IS_009, SC_012, IS_004];

