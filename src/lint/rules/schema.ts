/** Schema-shape rules: IS-003, IS-010 (with move-to-enums plan), SC-011 (with fix), SC-013 (with the P-14 regex engine). */
import { posix } from 'node:path';
import { deepEqual, escapePointer, isPlainObject, pointerOf } from '../../util/canon.ts';
import { ENUM_ALLOWED, SCALAR_TYPES, SIMPLE_TYPE_ALLOWED } from '../../oas/tables.ts';
import { resolveTreeRef } from '../../graph/graph.ts';
import { relocate } from '../../graph/relocate.ts';
import type { Finding, JsonPatchOp } from '../../report/types.ts';
import type { RepoPath } from '../../store/store.ts';
import type { Tree, TreeFile } from '../../layout/tree.ts';
import type { FixPlan, RuleDefinition } from '../registry.ts';
import { compileSafeRegex, type SafeRegex } from '../regex.ts';
import { eachSchema, mk } from './util.ts';

const PARSE = ['IN-001', 'IN-002', 'IN-003', 'IN-004'];

function scalarType(t: unknown): { ok: boolean; nullable: boolean } {
  if (typeof t === 'string') return { ok: SCALAR_TYPES.has(t), nullable: false };
  if (Array.isArray(t)) {
    const nn = t.filter((x) => x !== 'null');
    return { ok: nn.length === 1 && SCALAR_TYPES.has(nn[0] as string) && t.length <= 2, nullable: t.includes('null') };
  }
  return { ok: false, nullable: false };
}

export const IS_003: RuleDefinition = {
  id: 'IS-003', version: 1, family: 'IS', title: 'shared-enum-shape', stage: 'graph', level: 'E', configurable: false, disableable: false,
  dependsOn: PARSE, cacheScope: 'file',
  appliesTo: (f) => f.kind === 'shared-enum' && f.value !== undefined,
  evaluateFile(ctx, f) {
    const out: Finding[] = [];
    const v = f.value;
    const bad = (pointer: string, template: string, actual?: unknown) => out.push(mk(ctx.tree, { rule: 'IS-003', level: 'E', file: f.path, pointer, template, ...(actual !== undefined ? { actual } : {}), action: 'Make the file a pure enum: a scalar type with enum values or a oneOf of const values.' }));
    if (!isPlainObject(v)) { bad('', 'not-object'); return out; }
    for (const k of Object.keys(v)) {
      if (k.startsWith('x-')) continue;
      if (!ENUM_ALLOWED.has(k)) bad(pointerOf([k]), 'keyword-not-allowed', k);
    }
    const st = scalarType(v.type);
    if (!st.ok) bad('/type', 'enum-type', v.type ?? null);
    if (!('enum' in v) && !('oneOf' in v)) bad('', 'no-values');
    if (Array.isArray(v.oneOf)) v.oneOf.forEach((m, i) => {
      if (!isPlainObject(m) || !('const' in m) || Object.keys(m).some((k) => !['const', 'title', 'description', 'deprecated'].includes(k) && !k.startsWith('x-'))) bad(pointerOf(['oneOf', i]), 'oneof-not-const');
    });
    if (st.nullable) {
      const values = Array.isArray(v.enum) ? v.enum : Array.isArray(v.oneOf) ? v.oneOf.map((m) => (isPlainObject(m) ? m.const : undefined)) : [];
      if (!values.includes(null)) bad('/type', 'nullable-without-null');
    }
    return out;
  },
};

export const IS_010: RuleDefinition = {
  id: 'IS-010', version: 1, family: 'IS', title: 'simple-type-shape', stage: 'graph', level: 'E', configurable: false, disableable: false,
  dependsOn: PARSE, cacheScope: 'file',
  appliesTo: (f) => f.kind === 'shared-type' && f.value !== undefined,
  evaluateFile(ctx, f) {
    const out: Finding[] = [];
    const v = f.value;
    if (!isPlainObject(v)) return [mk(ctx.tree, { rule: 'IS-010', level: 'E', file: f.path, pointer: '', template: 'not-object' })];
    const enumLike = 'enum' in v || 'const' in v;
    const movable = enumLike && Object.keys(v).every((k) => ENUM_ALLOWED.has(k) || k.startsWith('x-'));
    for (const k of Object.keys(v)) {
      if (k.startsWith('x-') || SIMPLE_TYPE_ALLOWED.has(k)) continue;
      const isEnum = k === 'enum' || k === 'const';
      out.push(mk(ctx.tree, {
        rule: 'IS-010', level: 'E', file: f.path, pointer: pointerOf([k]), template: isEnum ? 'enum-in-type' : 'keyword-not-allowed', actual: k,
        ...(isEnum && movable ? {
          fixability: 'conditional' as const, action: 'Move the file to shared/enums/ and rewrite every reference.', command: 'apicli fix --write --only IS-010',
          preconditions: ['every keyword of the file is allowed in a shared enum', `shared/enums/ has no file with the same name`],
        } : { action: isEnum ? 'Move the enum to shared/enums/ (conditional fix) or remove it.' : 'Remove the keyword; a simple type wraps one scalar type.' }),
      }));
    }
    if (!scalarType(v.type).ok) out.push(mk(ctx.tree, { rule: 'IS-010', level: 'E', file: f.path, pointer: '/type', template: 'type-not-scalar', actual: v.type ?? null, action: 'Use exactly one scalar type, optionally with "null".' }));
    return out;
  },
  fix: {
    fixability: 'conditional', gate: 'preserve',
    plan(ctx, findings) {
      const plans: FixPlan[] = [];
      const done = new Set<RepoPath>();
      for (const f of findings) {
        if (f.remediation.fixability !== 'conditional' || !f.location.file || done.has(f.location.file)) continue;
        const file = f.location.file;
        const to = ctx.tree.repo(`shared/enums/${posix.basename(file)}`);
        if (ctx.tree.file(to)) continue;
        done.add(file);
        const r = relocate(ctx.tree, ctx.graph, new Map([[file, to]]));
        plans.push({
          resolves: findings.filter((x) => x.location.file === file).map((x) => x.id), action: 'move',
          planned: [{ type: 'relocation', from: { file, pointer: '' }, to: { file: to, pointer: '' } }],
          edits: [...[...r.writes].map(([p, content]) => ({ kind: 'write' as const, file: p, content })), ...r.deletes.map((p) => ({ kind: 'delete' as const, file: p }))],
        });
      }
      return plans;
    },
  },
};

const SCHEMA_FILE = (f: TreeFile) => f.value !== undefined && (f.kind === 'operation' || f.kind === 'local-schema' || f.kind === 'shared-error' || f.kind === 'export' || f.kind === 'shared-exception' || f.kind === 'shared-enum' || f.kind === 'shared-type');
const rootCtxOf = (f: TreeFile) => (f.kind === 'operation' ? 'Operation' : 'Schema');

export const SC_011: RuleDefinition = {
  id: 'SC-011', version: 1, family: 'SC', title: 'discriminator-explicit', stage: 'graph', level: 'N', configurable: false, disableable: false,
  dependsOn: PARSE, cacheScope: 'closure',
  appliesTo: SCHEMA_FILE,
  evaluateFile(ctx, f) {
    const out: Finding[] = [];
    eachSchema(f.value, rootCtxOf(f), (node, path) => {
      const d = node.discriminator;
      if (!isPlainObject(d)) return;
      const members = [...(Array.isArray(node.oneOf) ? node.oneOf : []), ...(Array.isArray(node.anyOf) ? node.anyOf : [])];
      const mapping = isPlainObject(d.mapping) ? d.mapping : undefined;
      const covered = new Set<RepoPath>();
      for (const v of Object.values(mapping ?? {})) if (typeof v === 'string') { const r = resolveTreeRef(ctx.tree, f.path, v); if (r.to) covered.add(r.to); }
      const missing: { name: string; ref: string }[] = [];
      for (const m of members) {
        if (!isPlainObject(m) || typeof m.$ref !== 'string') continue;
        const r = resolveTreeRef(ctx.tree, f.path, m.$ref);
        if (!r.to || r.error) continue;
        const name = ctx.tree.file(r.to)?.name;
        if (!name || covered.has(r.to)) continue;
        if (mapping && name in mapping) return; // the implicit value is taken by another target: manual
        missing.push({ name, ref: m.$ref });
      }
      if (!missing.length) return;
      const dp = pointerOf([...path, 'discriminator']);
      const ops: JsonPatchOp[] = mapping
        ? missing.map((m) => ({ op: 'add' as const, path: `${dp}/mapping/${escapePointer(m.name)}`, value: m.ref }))
        : [{ op: 'add', path: `${dp}/mapping`, value: Object.fromEntries(missing.map((m) => [m.name, m.ref])) }];
      out.push(mk(ctx.tree, {
        rule: 'SC-011', level: 'N', file: f.path, pointer: dp, template: 'implicit-mapping', vars: { count: missing.length },
        actual: missing.map((m) => m.name), fixability: 'safe', action: 'Add the implicit values to mapping with the current schema names as values.',
        patch: ops, fileSha256: f.sha256, command: 'apicli fix --write --only SC-011',
      }));
    });
    return out;
  },
  fix: {
    fixability: 'safe', gate: 'preserve',
    plan: (_ctx, findings) => findings.filter((f) => f.remediation.patch).map((f) => ({ resolves: [f.id], action: 'update' as const, planned: [], edits: [{ kind: 'patch' as const, file: f.location.file!, ops: f.remediation.patch! }] })),
  },
};

// ---- SC-013 default validity ----
const regexCache = new Map<string, SafeRegex>();
function safeRegex(p: string): SafeRegex {
  let r = regexCache.get(p);
  if (!r) { r = compileSafeRegex(p); regexCache.set(p, r); }
  return r;
}

interface Verdict { errors: string[]; unsupported: string[] }

/** Validate an instance against a (tree) schema: type, enum, const, bounds, lengths, pattern, items, required, properties. */
export function validateInstance(tree: Tree, file: RepoPath, schema: unknown, value: unknown, depth = 0, v: Verdict = { errors: [], unsupported: [] }): Verdict {
  if (depth > 32 || !isPlainObject(schema)) return v;
  if (typeof schema.$ref === 'string') {
    const r = resolveTreeRef(tree, file, schema.$ref);
    const t = r.to && !r.error ? tree.file(r.to) : undefined;
    if (t?.value !== undefined) validateInstance(tree, t.path, t.value, value, depth + 1, v);
  }
  const types = typeof schema.type === 'string' ? [schema.type] : Array.isArray(schema.type) ? schema.type : undefined;
  if (types && !types.some((t) => typeMatches(t as string, value))) v.errors.push('type');
  if (Array.isArray(schema.enum) && !schema.enum.some((e) => deepEqual(e, value))) v.errors.push('enum');
  if ('const' in schema && !deepEqual(schema.const, value)) v.errors.push('const');
  if (typeof value === 'number') {
    if (typeof schema.minimum === 'number' && value < schema.minimum) v.errors.push('minimum');
    if (typeof schema.maximum === 'number' && value > schema.maximum) v.errors.push('maximum');
    if (typeof schema.exclusiveMinimum === 'number' && value <= schema.exclusiveMinimum) v.errors.push('exclusiveMinimum');
    if (typeof schema.exclusiveMaximum === 'number' && value >= schema.exclusiveMaximum) v.errors.push('exclusiveMaximum');
    if (typeof schema.multipleOf === 'number' && schema.multipleOf > 0 && Math.abs(value / schema.multipleOf - Math.round(value / schema.multipleOf)) > 1e-9) v.errors.push('multipleOf');
  }
  if (typeof value === 'string') {
    const len = [...value].length;
    if (typeof schema.minLength === 'number' && len < schema.minLength) v.errors.push('minLength');
    if (typeof schema.maxLength === 'number' && len > schema.maxLength) v.errors.push('maxLength');
    if (typeof schema.pattern === 'string') {
      const re = safeRegex(schema.pattern);
      if (!re.ok) v.unsupported.push(`pattern: ${re.reason}`);
      else {
        const m = re.test(value);
        if (m === 'budget') v.unsupported.push('pattern: step budget exceeded');
        else if (!m) v.errors.push('pattern');
      }
    }
  }
  if (Array.isArray(value)) {
    if (typeof schema.minItems === 'number' && value.length < schema.minItems) v.errors.push('minItems');
    if (typeof schema.maxItems === 'number' && value.length > schema.maxItems) v.errors.push('maxItems');
    if (isPlainObject(schema.items)) for (const x of value) validateInstance(tree, file, schema.items, x, depth + 1, v);
  }
  if (isPlainObject(value)) {
    if (Array.isArray(schema.required)) for (const r of schema.required) if (typeof r === 'string' && !(r in value)) v.errors.push('required');
    if (isPlainObject(schema.properties)) for (const [k, s] of Object.entries(schema.properties)) if (k in value) validateInstance(tree, file, s, value[k], depth + 1, v);
  }
  if (Array.isArray(schema.allOf)) for (const s of schema.allOf) validateInstance(tree, file, s, value, depth + 1, v);
  return v;
}

function typeMatches(t: string, v: unknown): boolean {
  switch (t) {
    case 'string': return typeof v === 'string';
    case 'number': return typeof v === 'number';
    case 'integer': return typeof v === 'number' && Number.isInteger(v);
    case 'boolean': return typeof v === 'boolean';
    case 'null': return v === null;
    case 'array': return Array.isArray(v);
    case 'object': return isPlainObject(v);
    default: return true;
  }
}

export const SC_013: RuleDefinition = {
  id: 'SC-013', version: 1, family: 'SC', title: 'default-validity', stage: 'graph', level: 'E', configurable: false, disableable: false,
  dependsOn: [...PARSE, 'RF-002'], cacheScope: 'closure',
  appliesTo: SCHEMA_FILE,
  evaluateFile(ctx, f) {
    const out: Finding[] = [];
    eachSchema(f.value, rootCtxOf(f), (node, path) => {
      if (!('default' in node)) return;
      const { default: dflt, ...schema } = node;
      const verdict = validateInstance(ctx.tree, f.path, schema, dflt);
      for (const u of verdict.unsupported) ctx.unsupported(`${f.path}: a default could not be checked (${u.split(':')[0]} evaluation not supported)`);
      if (!verdict.errors.length) return;
      out.push(mk(ctx.tree, {
        rule: 'SC-013', level: 'E', file: f.path, pointer: pointerOf([...path, 'default']), template: 'default-invalid', vars: { keywords: [...new Set(verdict.errors)].join(', ') },
        actual: dflt, expected: { keywords: [...new Set(verdict.errors)] }, action: 'Change the default value or the schema so that the default is valid.',
      }));
    });
    return out;
  },
};

export const SCHEMA_RULES: RuleDefinition[] = [IS_003, IS_010, SC_011, SC_013];
