/**
 * Rules whose detection already lives in the inventory (`src/layout/tree.ts`): wrapped as registered rules so the
 * runner gives them coverage, blocking, ownership and templated messages. Fixes for TR-003 and TR-012.
 */
import { posix } from 'node:path';
import { type Finding, type Level } from '../../report/types.ts';
import { decodeName, encodeName } from '../../layout/encode.ts';
import { relocate } from '../../graph/relocate.ts';
import type { FixPlan, RuleDefinition, Stage } from '../registry.ts';
import { messageText } from '../messages.ts';
import type { PlannedChange } from '../../compare/types.ts';
import { actualRootIndex, expectedRootIndex, rootIndexEnabled, sameRootIndex, writeRootIndex, type RootIndex } from '../../layout/rootIndex.ts';
import { mk } from './util.ts';

const PARSE_DEPS: string[] = [];

/** Re-template a foundation finding: its message may quote API content (route keys, names), ours never does. */
function retemplate(f: Finding): Finding {
  const text = messageText(f.rule, f.message.template, {});
  return { ...f, message: { template: f.message.template, text } };
}

function wrap(id: string, title: string, stage: Stage, level: Level, extra: Partial<RuleDefinition> = {}): RuleDefinition {
  return {
    id, version: 1, family: id.slice(0, 2) as RuleDefinition['family'], title, stage, level,
    configurable: false, disableable: false, mandatory: stage === 'parse' || stage === 'inventory',
    dependsOn: stage === 'layout' ? PARSE_DEPS : [], cacheScope: 'document',
    evaluate: (ctx) => ctx.tree.findings.filter((f) => f.rule === id).map(retemplate),
    ...extra,
  };
}

const tr003Fix: RuleDefinition['fix'] = {
  fixability: 'safe',
  gate: 'planned',
  plan(ctx, findings) {
    const map = new Map<string, string>();
    const resolves: string[] = [];
    for (const f of findings) {
      const file = f.location.file;
      if (!file) continue;
      resolves.push(f.id);
      const rel = ctx.tree.relOf(file);
      if (f.message.template === 'extension') { map.set(file, file.replace(/\.yml$/, '.yaml')); continue; }
      const m = /^operations\/([^/]+)\/(.*)$/.exec(rel);
      const base = posix.basename(rel, '.yaml');
      if (m && !isCanonicalOp(m[1]!)) {
        const canon = encodeName(decodeName(m[1]!), 'operationId');
        for (const p of ctx.tree.files.keys()) {
          const r = ctx.tree.relOf(p);
          if (r.startsWith(`operations/${m[1]}/`)) map.set(p, ctx.tree.repo(`operations/${canon}/${r.slice(`operations/${m[1]}/`.length)}`));
        }
      } else {
        const canon = encodeName(decodeName(base), 'component');
        map.set(file, ctx.tree.repo(posix.join(posix.dirname(rel), `${canon}.yaml`)));
      }
    }
    for (const [a, b] of [...map]) if (a === b) map.delete(a);
    if (!map.size) return [];
    const r = relocate(ctx.tree, ctx.graph, map);
    const planned: PlannedChange[] = [...map].map(([from, to]) => ({ type: 'relocation', from: { file: from, pointer: '' }, to: { file: to, pointer: '' } }));
    const plan: FixPlan = {
      resolves, action: 'rename', planned,
      edits: [...[...r.writes].map(([file, content]) => ({ kind: 'write' as const, file, content })), ...r.deletes.map((file) => ({ kind: 'delete' as const, file }))],
    };
    return [plan];
  },
};

function isCanonicalOp(enc: string): boolean {
  try { return encodeName(decodeName(enc), 'operationId') === enc; } catch { return false; }
}

const tr012Fix: RuleDefinition['fix'] = {
  fixability: 'safe',
  gate: 'preserve',
  plan(_ctx, findings) {
    return findings.filter((f) => f.level === 'N' && f.remediation.patch).map((f) => ({
      resolves: [f.id], action: 'update' as const, planned: [], edits: [{ kind: 'patch' as const, file: f.location.file!, ops: f.remediation.patch! }],
    }));
  },
};

const indexSize = (i: RootIndex) => [i.paths, i.webhooks].reduce((n, m) => n + Object.values(m ?? {}).reduce((k, item) => k + Object.keys(item).length, 0), 0);

/** TR-016: the root index (decision 55) does not match the operation files' routes. */
const TR_016: RuleDefinition = {
  id: 'TR-016', version: 1, family: 'TR', title: 'root-index', stage: 'layout', level: 'N', configurable: false, disableable: false,
  dependsOn: ['IN-001', 'IN-002', 'IN-003', 'IN-004'], cacheScope: 'document',
  evaluate(ctx) {
    const t = ctx.tree;
    const root = t.rootFile;
    if (!root || root.value === undefined || !rootIndexEnabled(t.manifest.layout)) return [];
    const expected = expectedRootIndex(t);
    const actual = actualRootIndex(root.value);
    if (sameRootIndex(actual, expected)) return [];
    return [mk(t, {
      rule: 'TR-016', level: 'N', file: root.path, pointer: '', template: 'root-index', actual: indexSize(actual), expected: indexSize(expected),
      fixability: 'safe', action: 'Regenerate the paths and webhooks index of openapi.yaml from the operation files.', fileSha256: root.sha256,
      command: 'aspec fix --write --only TR-016',
    })];
  },
  fix: {
    fixability: 'safe',
    gate: 'preserve',
    plan(ctx, findings) {
      const root = ctx.tree.rootFile;
      if (!root || !findings.length) return [];
      return [{ resolves: findings.map((f) => f.id), action: 'update', planned: [], edits: [{ kind: 'write', file: root.path, content: writeRootIndex(root.text, expectedRootIndex(ctx.tree)) }] }];
    },
  },
};

export const TREE_RULES: RuleDefinition[] = [
  wrap('IN-001', 'syntax', 'parse', 'E'),
  wrap('IN-002', 'duplicate-key', 'parse', 'E'),
  wrap('IN-003', 'json-values', 'parse', 'E'),
  wrap('IN-004', 'merge-marker', 'parse', 'E'),
  wrap('IN-006', 'configuration', 'inventory', 'E'),
  wrap('TR-001', 'unknown-entry', 'layout', 'W', { configurable: true }),
  wrap('TR-002', 'kind-mismatch', 'layout', 'E'),
  wrap('TR-003', 'name-encoding', 'layout', 'N', { fix: tr003Fix }),
  wrap('TR-004', 'case-collision', 'layout', 'E'),
  wrap('TR-005', 'route-form', 'layout', 'E'),
  wrap('TR-008', 'empty-operation', 'layout', 'W'),
  wrap('TR-010', 'route-collision', 'layout', 'E', { owner: { suppresses: ['GR-008'] } }),
  wrap('TR-012', 'operation-id-field', 'layout', 'N', { fix: tr012Fix }),
  wrap('TR-013', 'model-name-unique', 'layout', 'E'),
  wrap('TR-015', 'name-length', 'layout', 'E'),
  TR_016,
];

