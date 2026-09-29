/**
 * Placement migrations (SP-003; HLD §3.3 "Placement stability", DD §6.13.9; M-61). Track D3.
 *
 * `applyPlacementMigration` is what `apicli fix --only SP-003 --write` does: it moves the pinned placement of one or
 * more components to the placement split would choose now, re-homing the tree's current content (tree edits survive),
 * rewriting every reference and copy-group link, and checks the result with gate mode `planned` and a
 * `placement-migration` planned change. Track C's `fix` command is not wired to SP-003 yet, so this is exposed as a
 * function.
 */
import { posix } from 'node:path';
import { codePointCompare, sha256 } from '../../util/canon.ts';
import { classify } from '../../layout/tree.ts';
import { decodeName } from '../../layout/encode.ts';
import { rootContextForKind } from '../../oas/context.ts';
import { serializeValue } from '../../yaml/serialize.ts';
import { MemoryStore } from '../../store/store.ts';
import { loadTree } from '../../layout/tree.ts';
import { compareInputFromTree } from '../../compare/fromTree.ts';
import { runGate } from '../../compare/gates.ts';
import { applyJournaled } from '../../txn/journal.ts';
import { makeFinding, type Finding } from '../../report/types.ts';
import type { GateResult, PlannedChange } from '../../compare/types.ts';
import { materializeBindings } from '../split.ts';
import { opFolderOf, relLink, resolveRef, rewriteRefs, Side, type FileMap, type Link } from './side.ts';
import type { PlacementMigration } from './pin.ts';

export interface MigrationResult {
  writes: Map<string, string | null>;
  files: FileMap;
  planned: PlannedChange[];
  gate: GateResult;
  newNames: string[];
  removedNames: string[];
  applied: boolean;
  skipped: { id: string; reason: string }[];
}

const nameOf = (p: string) => decodeName(posix.basename(p, '.yaml'));
const isLocal = (root: string, p: string) => opFolderOf(root, p) !== undefined && /\/schemas\/[^/]+\.yaml$/.test(p);

async function docOf(files: FileMap): Promise<Record<string, unknown>> {
  const tree = await loadTree(new MemoryStore(Object.fromEntries(files)));
  const ci = compareInputFromTree(tree);
  materializeBindings(tree, ci.doc);
  return ci.doc;
}

/** Apply one migration to a file map (pure). */
function applyOne(root: string, files: FileMap, m: PlacementMigration): FileMap | string {
  if (m.reason === 'extraction' || m.to.kind === 'shared+local-copies') return 'migration kind is not applied automatically in the POC (optional or partial-use copy); edit manually';
  const side = new Side('tree', root, files);
  const from = m.from.files.filter((p) => side.get(p));
  if (!from.length) return 'pinned files are no longer in the tree';
  const to = [...m.to.files].sort(codePointCompare);
  const fromSet = new Set(from);
  const toSet = new Set(to);
  const pick = (candidates: string[], refOp: string | undefined) => candidates.find((c) => opFolderOf(root, c) === refOp) ?? candidates.find((c) => !isLocal(root, c)) ?? candidates[0]!;
  const map = (referrer: string) => (q: string): string | undefined => (fromSet.has(q) ? pick(to, opFolderOf(root, referrer)) : undefined);
  const out = new Map(files);
  // new placement files: content from the pinned file in the same operation, else the shared one
  const newLinks = new Map<string, Link[]>();
  for (const t of to) {
    const src = pick(from, opFolderOf(root, t));
    const f = side.get(src)!;
    const ctx = rootContextForKind(classify(root ? t.slice(root.length + 1) : t, 'templates').kind);
    const value = rewriteRefs(f.value, src, t, map(t));
    out.set(t, serializeValue(value, ctx, { comments: f.comments }));
    newLinks.set(t, []);
  }
  for (const p of from) if (!toSet.has(p)) out.delete(p);
  // copy group of the new placement (origin: first operation in code-point order, as split does)
  const locals = to.filter((p) => isLocal(root, p));
  if (locals.length >= 2 && locals.length === to.length) {
    const origin = [...locals].sort((a, b) => codePointCompare(opFolderOf(root, a)!, opFolderOf(root, b)!))[0]!;
    for (const p of locals) newLinks.set(p, p === origin ? locals.filter((x) => x !== origin).map((x) => ({ kind: 'copy' as const, target: relLink(origin, x) })) : [{ kind: 'copy-of' as const, target: relLink(p, origin) }]);
  }
  // every other file: rewrite references into the old placement, drop links to removed files
  const final = new Side('tree', root, out);
  for (const f of final.files.values()) {
    if (toSet.has(f.path)) {
      out.set(f.path, serializeValue(f.value, f.ctx, { comments: f.comments, links: newLinks.get(f.path) ?? [] }));
      continue;
    }
    const value = rewriteRefs(f.value, f.path, f.path, map(f.path));
    const links = f.links.filter((l) => { const t = resolveRef(f.path, l.target); return out.has(t) && !fromSet.has(t); });
    const text = serializeValue(value, f.ctx, { comments: f.comments, links });
    if (text !== f.text) out.set(f.path, text);
  }
  return out;
}

/**
 * `fix --only SP-003 --write`: apply migrations to the tree at `cwd` (or to `files` in memory) under gate `planned`.
 * Writes through the fix transaction only when `write` is set and the gate passes.
 */
export async function applyPlacementMigration(o: { cwd?: string; files: FileMap; root: string; migrations: PlacementMigration[]; write?: boolean }): Promise<MigrationResult> {
  let files: FileMap = new Map(o.files);
  const skipped: { id: string; reason: string }[] = [];
  const added = new Set<string>(), removed = new Set<string>();
  const renames: { from: string; to: string }[] = [];
  for (const m of o.migrations) {
    const r = applyOne(o.root, files, m);
    if (typeof r === 'string') { skipped.push({ id: m.id, reason: r }); continue; }
    files = r;
    const fromNames = new Set(m.from.files.map(nameOf)), toNames = new Set(m.to.files.map(nameOf));
    if (fromNames.size === 1 && toNames.size === 1 && [...fromNames][0] !== [...toNames][0]) renames.push({ from: [...fromNames][0]!, to: [...toNames][0]! });
    else {
      for (const n of toNames) if (!fromNames.has(n)) added.add(n);
      for (const n of fromNames) if (!toNames.has(n)) removed.add(n);
    }
  }
  const planned: PlannedChange[] = [{ type: 'placement-migration', renames, added: [...added].sort(codePointCompare), removed: [...removed].sort(codePointCompare) }];
  const gate = runGate({ mode: 'planned', before: await docOf(o.files), after: await docOf(files), planned });
  const writes = new Map<string, string | null>();
  for (const [p, t] of files) if (o.files.get(p) !== t) writes.set(p, t);
  for (const p of o.files.keys()) if (!files.has(p)) writes.set(p, null);
  let applied = false;
  if (o.write && gate.ok && o.cwd && writes.size) {
    applyJournaled(o.cwd, `sp003-${sha256([...writes.keys()].join('\n')).slice(0, 12)}`, 'fix --only SP-003', 'planned', writes);
    applied = true;
  }
  return { writes, files, planned, gate, newNames: [...added, ...renames.map((r) => r.to)].sort(codePointCompare), removedNames: [...removed, ...renames.map((r) => r.from)].sort(codePointCompare), applied, skipped };
}

/** SP-003 finding for a migration; `blocks` lists the findings the pinned placement now causes. */
export function sp003Finding(m: PlacementMigration, blocks: Finding[]): Finding {
  const f = makeFinding({
    rule: 'SP-003', level: m.optional ? 'I' : 'W', file: m.from.files[0] ?? m.to.files[0], identityPath: `migration/${m.id}`, template: 'placement-migration',
    text: `Upstream change makes split place ${m.component} as ${m.to.kind} (now ${m.from.kind}, pinned by sync): ${m.creates.length} file(s) to create, ${m.removes.length} to remove${m.publicNameChanges.length ? `, public names change: ${m.publicNameChanges.map((c) => `${c.from || '∅'}→${c.to || '∅'}`).join(', ')}` : ''}.`,
    actual: m, fixability: 'conditional', action: m.optional ? 'Optional: apply the migration as a separate commit.' : 'Apply the migration as a separate commit.', command: 'apicli fix --only SP-003 --write',
  });
  if (blocks.length) f.blocks = blocks.map((b) => b.id);
  return f;
}
