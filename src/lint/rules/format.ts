/** Normalization, granularity and example rules: NM-002 (safe fix), GR-003 (name-creating extraction), EX-001 (conditional externalization). */
import { isPlainObject, pointerOf } from '../../util/canon.ts';
import { compareKeys, walkWithContext, rootContextForKind, classifyStatus } from '../../oas/context.ts';
import { PRIORITY } from '../../oas/tables.ts';
import { exampleFileName, pascal, shorten, words } from '../../layout/naming.ts';
import { encodeName } from '../../layout/encode.ts';
import { resolveRelative } from '../../store/store.ts';
import { relativeRef } from '../../graph/relocate.ts';
import { serializeValue } from '../../yaml/serialize.ts';
import type { Finding } from '../../report/types.ts';
import type { RepoPath } from '../../store/store.ts';
import type { Tree, TreeFile } from '../../layout/tree.ts';
import type { FixPlan, RuleDefinition } from '../registry.ts';
import { eachSchema, mk, valueAt } from './util.ts';

const PARSE = ['IN-001', 'IN-002', 'IN-003', 'IN-004'];

export const NM_002: RuleDefinition = {
  id: 'NM-002', version: 1, family: 'NM', title: 'object-field-order', stage: 'layout', level: 'N', configurable: false, disableable: false,
  dependsOn: PARSE, cacheScope: 'file',
  appliesTo: (f) => f.value !== undefined && rootContextForKind(f.kind) !== 'Opaque',
  evaluateFile(ctx, f) {
    const out: Finding[] = [];
    walkWithContext(f.value, rootContextForKind(f.kind), (node, c, path, kind) => {
      if (!isPlainObject(node) || kind === 'ordered-map' || !PRIORITY[c] || c.startsWith('map<')) return;
      const keys = Object.keys(node);
      const sorted = [...keys].sort((a, b) => compareKeys(c, a, b));
      if (keys.some((k, i) => k !== sorted[i])) {
        out.push(mk(ctx.tree, { rule: 'NM-002', level: 'N', file: f.path, pointer: pointerOf(path), template: 'field-order', actual: keys, expected: sorted, fixability: 'safe', action: 'Reorder the fields with the canonical ordering planner.', patch: [], fileSha256: f.sha256, command: 'apicli fix --write --only NM-002' }));
      }
    });
    return out;
  },
  fix: {
    fixability: 'safe', gate: 'preserve',
    plan(_ctx, findings) {
      const byFile = new Map<RepoPath, string[]>();
      for (const f of findings) if (f.location.file) byFile.set(f.location.file, [...(byFile.get(f.location.file) ?? []), f.id]);
      return [...byFile].map(([file, ids]) => ({ resolves: ids, action: 'update' as const, planned: [{ type: 'ordering' as const, file, pointer: '' }], edits: [{ kind: 'patch' as const, file, ops: [] }] }));
    },
  },
};

const capWords = (s: string) => words(s).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join('');

/** Name of an extracted inline schema by the naming policy (HLD §3.4). */
export function extractionName(tree: Tree, f: TreeFile, path: (string | number)[]): string {
  const op = pascal(f.operationId!);
  let head: string;
  let i = 0;
  if (f.kind === 'local-schema') head = f.name!;
  else {
    const v = f.value as Record<string, unknown>;
    if (path[0] === 'requestBody') { head = `${op}Request`; i = path.indexOf('schema') + 1; }
    else if (path[0] === 'responses') {
      const status = String(path[1]);
      const cls = classifyStatus(Object.keys(isPlainObject(v.responses) ? v.responses : {}));
      const firstSuccess = [...cls].find(([, c]) => c === 'success')?.[0];
      head = status === firstSuccess ? `${op}Response` : `${op}Response${status === 'default' ? 'Default' : status}`;
      i = path.indexOf('schema') + 1;
    } else if (path[0] === 'parameters') {
      const p = valueAt(v, path.slice(0, 2)) as Record<string, unknown> | undefined;
      head = `${op}Param${capWords(String(p?.name ?? path[1]))}`;
      i = path.indexOf('schema') + 1;
    } else { head = `${op}Inline`; i = path.length; }
  }
  let tail = '';
  for (; i < path.length; i++) {
    const s = path[i]!;
    if (s === 'properties' && path[i + 1] !== undefined) { tail += capWords(String(path[i + 1])); i++; }
    else if (s === 'items') tail += 'Item';
    else if ((s === 'allOf' || s === 'oneOf' || s === 'anyOf') && typeof path[i + 1] === 'number') { tail += `Variant${Number(path[i + 1]) + 1}`; i++; }
    else if (s === 'additionalProperties') tail += 'Value';
  }
  return shorten(tail ? [head, tail] : [head]).name;
}

function rebaseRefs(tree: Tree, from: RepoPath, to: RepoPath, node: unknown): unknown {
  const walk = (v: unknown, key?: string): unknown => {
    if (Array.isArray(v)) return v.map((x) => walk(x));
    if (!isPlainObject(v)) return v;
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) {
      if (k === '$ref' && typeof x === 'string' && !x.includes('#')) {
        try { out[k] = relativeRef(to, resolveRelative(from, x, tree.root)); } catch { out[k] = x; }
      } else if (key === 'discriminator' && k === 'mapping' && isPlainObject(x)) {
        out[k] = Object.fromEntries(Object.entries(x).map(([mk2, mv]) => { try { return [mk2, typeof mv === 'string' ? relativeRef(to, resolveRelative(from, mv, tree.root)) : mv]; } catch { return [mk2, mv]; } }));
      } else out[k] = walk(x, k);
    }
    return out;
  };
  return walk(node);
}

export const GR_003: RuleDefinition = {
  id: 'GR-003', version: 1, family: 'GR', title: 'inline-object-size', stage: 'layout', level: 'W', configurable: true, disableable: true,
  dependsOn: PARSE, cacheScope: 'file',
  appliesTo: (f) => f.value !== undefined && (f.kind === 'operation' || f.kind === 'local-schema' || f.kind === 'shared-error' || f.kind === 'export' || f.kind === 'shared-exception'),
  evaluateFile(ctx, f) {
    const out: Finding[] = [];
    const threshold = ctx.tree.manifest.lint.thresholds['GR-003'] ?? 5;
    eachSchema(f.value, f.kind === 'operation' ? 'Operation' : 'Schema', (node, path) => {
      if (f.kind !== 'operation' && path.length === 0) return;
      if (!isPlainObject(node.properties)) return;
      const n = Object.keys(node.properties).length;
      if (n <= threshold) return;
      const extractable = !!f.operationId;
      out.push(mk(ctx.tree, {
        rule: 'GR-003', level: 'W', file: f.path, pointer: pointerOf(path), template: 'inline-object-size', vars: { count: n, threshold },
        actual: { metric: n }, expected: { threshold },
        ...(extractable ? { fixability: 'conditional' as const, action: 'Extract the inline object into a local schema file (creates a new public model name).', command: 'apicli fix --write --only GR-003', preconditions: ['the generated name is not used yet'] } : { action: 'Extract the inline object into its own schema by hand.' }),
      }));
    });
    return out;
  },
  fix: {
    fixability: 'conditional', optIn: true, gate: 'planned',
    plan(ctx, findings) {
      const plans: FixPlan[] = [];
      const taken = new Set<string>();
      // deepest first so nested extractions do not overlap their parents in one run
      for (const f of [...findings].sort((a, b) => (b.location.pointer ?? '').length - (a.location.pointer ?? '').length)) {
        if (f.remediation.fixability !== 'conditional' || !f.location.file) continue;
        const file = ctx.tree.file(f.location.file)!;
        const path = (f.location.pointer ?? '').split('/').slice(1).map((s) => s.replace(/~1/g, '/').replace(/~0/g, '~')).map((s) => (/^\d+$/.test(s) ? Number(s) : s));
        if (findings.some((o) => o !== f && o.location.file === f.location.file && (f.location.pointer ?? '').startsWith((o.location.pointer ?? '') + '/'))) continue; // an ancestor is also extracted: do it in a later run
        const name = extractionName(ctx.tree, file, path);
        if (ctx.tree.schemas.has(name) || taken.has(name)) continue;
        taken.add(name);
        const folder = ctx.tree.operations.get(file.operationId!)!.folder;
        const newFile = `${folder}/schemas/${encodeName(name, 'component')}.yaml`;
        const node = valueAt(file.value, path);
        const content = serializeValue(rebaseRefs(ctx.tree, file.path, newFile, node), 'Schema');
        plans.push({
          resolves: [f.id], action: 'create', newNames: [name],
          planned: [{ type: 'extraction', source: { file: file.path, pointer: f.location.pointer! }, name, file: newFile }],
          edits: [{ kind: 'write', file: newFile, content }, { kind: 'patch', file: file.path, ops: [{ op: 'replace', path: f.location.pointer!, value: { $ref: relativeRef(file.path, newFile) } }] }],
        });
      }
      return plans;
    },
  },
};

export const EX_001: RuleDefinition = {
  id: 'EX-001', version: 2, family: 'EX', title: 'external-source', stage: 'layout', level: 'N', configurable: false, disableable: false,
  dependsOn: PARSE, cacheScope: 'file',
  appliesTo: (f) => f.value !== undefined && (f.kind === 'operation' || f.kind === 'local-schema'),
  evaluateFile(ctx, f) {
    const out: Finding[] = [];
    if (f.kind === 'operation') {
      walkWithContext(f.value, 'Operation', (node, c, path) => {
        if (c !== 'Example' || !isPlainObject(node) || path[path.length - 2] !== 'examples') return;
        out.push(mk(ctx.tree, { rule: 'EX-001', level: 'N', file: f.path, pointer: pointerOf(path), template: 'inline-example', fixability: 'conditional', action: 'Move the Example Object to the operation’s examples/ folder and reference it.', command: 'apicli fix --write --only EX-001' }));
      });
    } else if (ctx.tree.manifest.layout.style !== 'paths') {
      // paths layout (HLD 1.10): schema examples stay inline in the schema file
      eachSchema(f.value, 'Schema', (node, path) => {
        if (Array.isArray(node.examples)) out.push(mk(ctx.tree, { rule: 'EX-001', level: 'N', file: f.path, pointer: pointerOf([...path, 'examples']), template: 'schema-examples', fixability: 'conditional', action: 'Move each value to an example file and bind it with x-apispectree-examples.' }));
      });
    }
    return out;
  },
  fix: {
    fixability: 'conditional', gate: 'preserve',
    plan(ctx, findings) {
      const plans: FixPlan[] = [];
      const taken = new Map<string, Set<string>>();
      for (const f of findings) {
        if (f.message.template !== 'inline-example' || !f.location.file) continue;
        const file = ctx.tree.file(f.location.file)!;
        const op = ctx.tree.operations.get(file.operationId!)!;
        const t = taken.get(op.operationId) ?? new Set([...op.examples.values()].map((p) => p.slice(p.lastIndexOf('/') + 1).toLowerCase()));
        taken.set(op.operationId, t);
        const path = (f.location.pointer ?? '').split('/').slice(1).map((s) => s.replace(/~1/g, '/').replace(/~0/g, '~'));
        const name = path[path.length - 1]!;
        const ci = path.indexOf('content');
        const media = ci >= 0 ? path[ci + 1]! : 'none';
        const slot = path[0] === 'requestBody' ? 'request' : path[0] === 'responses' ? `response-${path[1]}` : path[0] === 'parameters' ? `parameter-${String((valueAt(file.value, [path[0], Number(path[1])]) as Record<string, unknown> | undefined)?.name ?? path[1])}` : 'example';
        const fileName = exampleFileName(slot, media, name, t);
        const newFile = `${op.folder}/examples/${fileName}`;
        plans.push({
          resolves: [f.id], action: 'create',
          planned: [{ type: 'relocation', from: { file: file.path, pointer: f.location.pointer! }, to: { file: newFile, pointer: '' } }],
          edits: [{ kind: 'write', file: newFile, content: serializeValue(valueAt(file.value, path.map((s) => (/^\d+$/.test(s) ? Number(s) : s))), 'Example') }, { kind: 'patch', file: file.path, ops: [{ op: 'replace', path: f.location.pointer!, value: { $ref: `./examples/${fileName}` } }] }],
        });
      }
      return plans;
    },
  },
};

export const FORMAT_RULES: RuleDefinition[] = [NM_002, GR_003, EX_001];
