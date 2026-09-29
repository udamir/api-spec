/**
 * `apicli move --name` (HLD §5.1, DD §6.16, M-45): rename a schema file, a security scheme or an operation folder
 * through the relocation map, rewriting references, discriminator mapping targets, link lines, `links.*.operationId`
 * and security requirements. `--cascade` also renames the operation's local schemas that start with the old `<Op>`.
 * Gate `planned` with `rename` changes.
 */
import { posix } from 'node:path';
import { encodeName, foldKey } from '../layout/encode.ts';
import { pascal } from '../layout/naming.ts';
import { relocate } from '../graph/relocate.ts';
import { makeFinding, type Finding } from '../report/types.ts';
import type { RefGraph } from '../graph/graph.ts';
import type { Tree } from '../layout/tree.ts';
import type { PlannedChange } from '../compare/types.ts';
import type { RepoPath } from '../store/store.ts';
import type { FileEdit, FixPlan } from '../lint/registry.ts';
import { messageText } from '../lint/messages.ts';

export interface MoveOptions { target: string; name: string; cascade?: boolean }
export interface MovePlan { findings: Finding[]; plan?: FixPlan; kind?: 'schema' | 'scheme' | 'operation' }

function resolveTarget(tree: Tree, t: string): RepoPath | undefined {
  const clean = t.replace(/\/$/, '');
  for (const cand of [clean, tree.repo(clean)]) {
    if (tree.file(cand)) return cand;
    if ([...tree.files.keys()].some((p) => p.startsWith(cand + '/'))) return cand;
  }
  return undefined;
}

export function planMove(tree: Tree, graph: RefGraph, o: MoveOptions): MovePlan {
  const findings: Finding[] = [];
  const bad = (rule: string, template: string, extra: Partial<Parameters<typeof makeFinding>[0]> = {}) =>
    findings.push(makeFinding({ rule, level: 'E', template, text: messageText(rule, template, {}), action: 'Nothing was written; choose another name.', ...extra }));
  const target = resolveTarget(tree, o.target);
  if (!target) { bad('RF-002', 'target-missing', { actual: o.target }); return { findings }; }
  const map = new Map<RepoPath, RepoPath>();
  const planned: PlannedChange[] = [];
  const renameOps = new Map<string, string>();
  const renameSchemes = new Map<string, string>();
  const newNames: string[] = [];
  let kind: MovePlan['kind'];
  const file = tree.file(target);
  if (file && tree.schemaByFile.has(target)) {
    kind = 'schema';
    const old = file.name!;
    if (tree.schemas.has(o.name)) bad('TR-013', 'model-name-unique', { actual: o.name });
    else if ([...tree.schemas.keys()].some((n) => n !== old && foldKey(n) === foldKey(o.name))) bad('TR-004', 'case-collision', { actual: o.name });
    map.set(target, `${posix.dirname(target)}/${encodeName(o.name, 'component')}.yaml`);
    planned.push({ type: 'rename', kind: 'schema', from: old, to: o.name });
    newNames.push(o.name);
  } else if (file && file.kind === 'security-scheme') {
    kind = 'scheme';
    const old = file.name!;
    if (tree.securitySchemes.has(o.name)) bad('TR-013', 'model-name-unique', { actual: o.name });
    map.set(target, `${posix.dirname(target)}/${encodeName(o.name, 'component')}.yaml`);
    renameSchemes.set(old, o.name);
    planned.push({ type: 'rename', kind: 'scheme', from: old, to: o.name });
  } else {
    const m = /(?:^|\/)operations\/([^/]+)$/.exec(target);
    const op = m ? [...tree.operations.values()].find((x) => x.folder === target) : undefined;
    if (!op) { bad('TR-002', 'kind-mismatch', { actual: o.target }); return { findings }; }
    kind = 'operation';
    const enc = encodeName(o.name, 'operationId');
    const newFolder = `${posix.dirname(op.folder)}/${enc}`;
    for (const other of tree.operations.values()) if (other !== op && foldKey(other.folder.slice(other.folder.lastIndexOf('/') + 1)) === foldKey(enc)) bad('TR-004', 'case-collision', { actual: o.name });
    renameOps.set(op.operationId, o.name);
    planned.push({ type: 'rename', kind: 'operation', from: op.operationId, to: o.name });
    const oldP = pascal(op.operationId);
    const newP = pascal(o.name);
    for (const p of tree.files.keys()) {
      if (!p.startsWith(op.folder + '/')) continue;
      let rest = p.slice(op.folder.length + 1);
      const sch = tree.schemaByFile.get(p);
      if (o.cascade && sch && sch.name.startsWith(oldP)) {
        const nn = newP + sch.name.slice(oldP.length);
        if (tree.schemas.has(nn)) bad('TR-013', 'model-name-unique', { actual: nn });
        rest = `${posix.dirname(rest)}/${encodeName(nn, 'component')}.yaml`;
        planned.push({ type: 'rename', kind: 'schema', from: sch.name, to: nn });
        newNames.push(nn);
      }
      map.set(p, `${newFolder}/${rest}`);
    }
  }
  if (findings.length) return { findings, kind };
  const r = relocate(tree, graph, map, { operations: renameOps, schemes: renameSchemes });
  const edits: FileEdit[] = [...[...r.writes].map(([f, content]) => ({ kind: 'write' as const, file: f, content })), ...r.deletes.map((f) => ({ kind: 'delete' as const, file: f }))];
  return { findings, kind, plan: { resolves: [], action: 'rename', planned, edits, newNames } };
}
