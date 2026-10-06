/**
 * `aspec prepare` (EMD §13.2): make a ticket branch mergeable into the target without conflicts.
 *
 * 1. Resolve the target tip T and the merge base B. 2. Masked mergeability: `git merge-tree --write-tree` of B, T and
 * HEAD with every `x-aspec-rev` block and the root index removed, plus the element-level clash check (an element
 * changed on both sides stops with CC-011). 3. Change set of the merged content against T. 4. Breaking-change gate
 * (CC-006). 5–6. Stamps and `uses` from T. 7. Validation (`check` with the CC rules). 8. One fix transaction writes the
 * files; one commit with the trailers `Aspec-Ticket`, `Aspec-Target`, `Aspec-Delta`.
 *
 * Commit strategy (POC finding, E-55): with `merge-parent` (default) the prepare commit has T as a second parent
 * whenever T moved since B, so the merge base of the prepared branch and T is T and a plain text merge can never
 * conflict. `single-parent` is the EMD's literal reading (one commit on HEAD); it conflicts in the plain merge when
 * the target restamped an operation the branch also stamps (derived-value clash, E-55 TC-04).
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { canonicalJson, codePointCompare, isPlainObject, sha256 } from '../util/canon.ts';
import { FsStore, MemoryStore, type RepoPath } from '../store/store.ts';
import { loadTree, type Tree } from '../layout/tree.ts';
import { makeFinding, type Finding } from '../report/types.ts';
import { runCheck } from '../lint/check.ts';
import type { CheckResult } from '../lint/types.ts';
import { breakingEndpoints, CC_TEMPLATES, maskedState } from '../lint/rules/change.ts';
import { runTransaction, type TxnResult } from '../txn/transaction.ts';
import { recoverTransactions, type ApplyHooks } from '../txn/journal.ts';
import type { PlanOp, TxnPlan } from '../txn/plan.ts';
import { diffStates } from '../change/state.ts';
import { git } from '../vcs/git.ts';
import { changeConfig, type ChangeConfig } from './config.ts';
import { currentBranch, resolveTicket, type TicketResult } from './ticket.ts';
import { attachChange } from './analysis.ts';
import { computeChangeSet, type ChangeSet } from './changeset.ts';
import { classifyEndpoints } from './endpoints.ts';
import { elementsOf } from './elements.ts';
import { planStamps, type StampEntry } from './stamp.ts';
import { setRevText, SUPERSEDE_KEYS } from './rev.ts';
import { applyPatchToText } from '../txn/astPatch.ts';
import { rootContextForKind } from '../oas/context.ts';
import { parseYaml, toValue } from '../yaml/parse.ts';
import type { JsonPatchOp } from '../report/types.ts';
import { expectedRootIndex, rootIndexEnabled, writeRootIndex } from '../layout/rootIndex.ts';
import { commitPaths, dirtyPaths, filesAt, isAncestor, maskedMerge, mergeBase, revParse, treeAt } from './gitops.ts';

const parseYamlValue = (text: string): unknown => toValue(parseYaml(text));

export interface PrepareOptions {
  /** repository directory (contains the manifest) */
  cwd: string;
  /** target revision (`origin/main`) */
  target: string;
  ticket?: string;
  /** branch name for ticket resolution (default: the current branch) */
  branch?: string;
  config?: Partial<ChangeConfig>;
  /** write the working tree only (EMD `--no-commit`) */
  noCommit?: boolean;
  strategy?: 'merge-parent' | 'single-parent';
  /** run `check` with the CC rules before writing (default true) */
  validate?: boolean;
  engine?: 'spectral' | 'redocly' | 'none';
  manifestPath?: string;
  hooks?: ApplyHooks;
}

export interface PrepareResult {
  status: 'prepared' | 'unchanged' | 'refused' | 'aborted';
  ticket?: string;
  ticketInfo: TicketResult;
  findings: Finding[];
  targetSha?: string;
  baseSha?: string;
  headSha?: string;
  commit?: string;
  /** elements stamped with this ticket */
  stamped: StampEntry[];
  /** files whose block changed only in `uses` */
  usesOnly: RepoPath[];
  /** files written (relative to the repository) */
  written: RepoPath[];
  changeSet?: ChangeSet;
  /** `sha256:` digest of the branch delta (B → HEAD, derived values masked) */
  deltaDigest?: string;
  trailers?: Record<string, string>;
  /** mergeability details */
  mergeability?: { clean: boolean; gitConflicts: string[]; clashes: string[] };
  txn?: TxnResult;
  check?: CheckResult;
  ms: Record<string, number>;
}

function finding(rule: string, template: string, extra: Partial<Parameters<typeof makeFinding>[0]> = {}): Finding {
  return makeFinding({ rule, level: 'E', template, text: CC_TEMPLATES[`${rule}:${template}`] ?? `Rule ${rule} reported a finding.`, ...extra });
}

/** Elements changed on both sides since the base (own content, masked), to different results. */
export function elementClashes(base: Tree, target: Tree, head: Tree): string[] {
  const b = elementsOf(base), t = elementsOf(target), h = elementsOf(head);
  const out: string[] = [];
  for (const id of new Set([...t.elements.keys(), ...h.elements.keys(), ...b.elements.keys()])) {
    const db = b.elements.get(id)?.digest, dt = t.elements.get(id)?.digest, dh = h.elements.get(id)?.digest;
    if (dt !== db && dh !== db && dt !== dh) out.push(id);
  }
  return out.sort(codePointCompare);
}

/**
 * Derived supersede links (EMD §13.2 step 6): a link to an operation that no longer exists (a removed `v<n>` after its
 * deprecation period) is dropped from the remaining operation.
 */
export function dropDanglingSupersedeLinks(final: Map<RepoPath, string>, tree: Tree): void {
  for (const op of tree.operationFiles()) {
    const text = final.get(op.path);
    if (text === undefined) continue;
    const v = parseYamlValue(text);
    if (!isPlainObject(v)) continue;
    const ops: JsonPatchOp[] = [];
    for (const k of SUPERSEDE_KEYS) if (typeof v[k] === 'string' && !tree.operations.has(v[k] as string)) ops.push({ op: 'remove', path: `/${k}` });
    if (ops.length) final.set(op.path, applyPatchToText(text, rootContextForKind('operation'), ops));
  }
}

/** Digest of the API-content delta from `base` to `head` (derived values masked). */
export function deltaDigest(base: Tree, head: Tree): string {
  return `sha256:${sha256(canonicalJson(diffStates(maskedState(base), maskedState(head))))}`;
}

export async function prepare(o: PrepareOptions): Promise<PrepareResult> {
  const ms: Record<string, number> = {};
  let t0 = performance.now();
  const lap = (k: string) => { ms[k] = Math.round(performance.now() - t0); t0 = performance.now(); };
  const cfg = changeConfig(o.config);
  const manifestPath = o.manifestPath ?? 'aspec.yaml';
  recoverTransactions(o.cwd);
  const branch = o.branch ?? (await currentBranch(o.cwd));
  const ticketInfo = resolveTicket({ ...(branch ? { branch } : {}), ...(o.ticket !== undefined ? { ticket: o.ticket } : {}) }, cfg);
  const res: PrepareResult = { status: 'refused', ticketInfo, findings: [], stamped: [], usesOnly: [], written: [], ms, ...(ticketInfo.ticket ? { ticket: ticketInfo.ticket } : {}) };
  if (!ticketInfo.ticket) {
    res.findings.push(finding('CC-001', ticketInfo.problem === 'pattern' ? 'pattern' : 'no-ticket', { actual: { branch: branch ?? null, candidate: ticketInfo.candidate ?? null }, expected: cfg.ticketPattern, action: 'Rename the branch or pass --ticket.' }));
    return res;
  }
  const ticket = ticketInfo.ticket;
  // 1. fetch and locate
  const T = await revParse(o.cwd, o.target);
  const H = await revParse(o.cwd, 'HEAD');
  if (!T || !H) { res.findings.push(finding('CC-011', 'target-moved', { actual: { target: o.target }, action: 'The target revision does not resolve.' })); return res; }
  const B = (await mergeBase(o.cwd, H, T))!;
  Object.assign(res, { targetSha: T, baseSha: B, headSha: H });
  const sides = await Promise.all([treeAt(o.cwd, B, manifestPath), treeAt(o.cwd, T, manifestPath), treeAt(o.cwd, H, manifestPath)]);
  const [bt, tt, ht] = sides.map((s) => s.tree) as [Tree, Tree, Tree];
  try {
    lap('load');
    // 2. masked mergeability
    const mm = await maskedMerge(o.cwd, B, T, H, tt.manifest);
    const clashes = elementClashes(bt, tt, ht);
    res.mergeability = { clean: mm.clean && !clashes.length, gitConflicts: mm.conflicts, clashes };
    lap('mergeability');
    if (!res.mergeability.clean) {
      for (const id of clashes) res.findings.push(finding('CC-011', 'target-moved', { actual: { element: id }, fixability: 'conditional', action: 'Rebase the branch onto the target.', command: `aspec rebase --onto ${o.target}` }));
      for (const p of mm.conflicts) if (!clashes.some((id) => elementsOf(ht).elementOf.get(p) === id)) res.findings.push(finding('CC-011', 'target-moved', { file: p, actual: { file: p }, fixability: 'conditional', action: 'Rebase the branch onto the target.', command: `aspec rebase --onto ${o.target}` }));
      return res;
    }
    // 3. change set of what lands: merged content against T
    const mergedStore = (await treeAt(o.cwd, mm.tree, manifestPath));
    sides.push(mergedStore);
    const merged = mergedStore.tree;
    const cs = await computeChangeSet(tt, merged, { stampEndpoints: cfg.stampEndpoints });
    res.changeSet = cs;
    res.deltaDigest = deltaDigest(bt, ht);
    lap('changeSet');
    // 4. breaking-change gate against T
    const classes = await classifyEndpoints(tt, merged);
    const breaking = await breakingEndpoints({ base: tt, target: tt, head: merged, classes });
    lap('classify');
    if (breaking.length) {
      res.findings.push(...breaking.map((b) => finding('CC-006', b.kind === 'breaking' ? 'breaking' : 'removal', {
        ...(b.file ? { file: b.file } : {}), context: { ...(b.operationId ? { operationId: b.operationId } : {}), route: b.key }, fixability: 'conditional',
        action: 'Create the next API version of the endpoint.', command: `aspec version ${b.operationId ?? b.key}`,
      })));
      return res;
    }
    // 5–6. stamps
    const sp = planStamps({ merged, target: tt, changeSet: cs, ticket, config: cfg });
    res.stamped = sp.stamped;
    res.usesOnly = sp.usesOnly;
    const strategy = o.strategy ?? 'merge-parent';
    const moved = !(await isAncestor(o.cwd, T, H));
    // what lands on T: the masked merge plus the stamps (also the content of a merge-parent prepare commit)
    const landed = new Map<RepoPath, string>();
    for (const [p, text] of await filesAt(o.cwd, mm.tree)) landed.set(p, text);
    for (const [p, text] of sp.writes) landed.set(p, text);
    // the masked merge removed the root index: regenerate it from the merged operations (decision 55)
    const rootPath = merged.repo('openapi.yaml');
    if (rootIndexEnabled(merged.manifest.layout) && landed.has(rootPath)) landed.set(rootPath, writeRootIndex(landed.get(rootPath)!, expectedRootIndex(merged)));
    dropDanglingSupersedeLinks(landed, merged);
    // final content of every repository file of the prepare commit
    const headFiles = await filesAt(o.cwd, H);
    let final = landed;
    if (strategy === 'single-parent' && moved) {
      // single-parent (EMD literal): HEAD's content plus the stamps of the changed elements only
      final = new Map(headFiles);
      const hs = new Set(sp.stamped.map((s) => s.element));
      for (const e of elementsOf(merged).elements.values()) {
        if (!e.stampFile || !hs.has(e.id)) continue;
        const hf = ht.file(e.stampFile);
        if (!hf) continue;
        final.set(e.stampFile, setRevText(hf.text, hf.kind, sp.blocks.get(e.id), hf.value));
      }
      dropDanglingSupersedeLinks(final, merged);
    }
    const writes = new Map<RepoPath, string | null>();
    for (const [p, text] of final) if (headFiles.get(p) !== text) writes.set(p, text);
    for (const p of headFiles.keys()) if (!final.has(p)) writes.set(p, null);
    // uncommitted changes are refused, except files that already hold what prepare writes (an interrupted earlier run)
    const onDisk = (p: RepoPath) => (existsSync(join(o.cwd, p)) ? readFileSync(join(o.cwd, p), 'utf8') : null);
    const dirty = (await dirtyPaths(o.cwd)).filter((p) => !(writes.has(p) && writes.get(p) === onDisk(p)));
    if (dirty.length) { res.status = 'refused'; res.findings.push(makeFinding({ rule: 'CC-011', level: 'E', template: 'dirty', text: 'The working tree has uncommitted changes; commit them before prepare.', actual: dirty.slice(0, 20) })); return res; }
    lap('stamp');
    // 7. validate what lands with the CC rules (baseline: T)
    const treeFiles: Record<string, string> = {};
    const root = tt.manifest.layout.root;
    for (const [p, text] of landed) if (p === manifestPath || root === '' || p.startsWith(root + '/')) treeFiles[p] = text;
    const prepared = await loadTree(new MemoryStore(treeFiles), { manifestPath });
    if (o.validate !== false) {
      attachChange(prepared, { base: tt, target: tt, ticket: ticketInfo, config: cfg, baseSha: T, targetSha: T });
      const chk = await runCheck(prepared, { engine: o.engine ?? 'none' });
      res.check = chk;
      const errors = chk.findings.filter((f) => f.level === 'E');
      lap('validate');
      if (errors.length) { res.status = 'aborted'; res.findings.push(...errors); return res; }
    }
    if (!writes.size) { res.status = 'unchanged'; return res; }
    // 8. one fix transaction, then the commit
    const before = await loadTree(new FsStore(o.cwd), { manifestPath });
    const inputs = new Map<RepoPath, string>();
    for (const f of before.files.values()) inputs.set(f.path, f.sha256);
    const ops: PlanOp[] = [{ id: 'op-0001', action: 'update', files: [...writes.keys()].sort(codePointCompare).map((path) => ({ path })), resolves: [], planned: [] }];
    const plan: TxnPlan = { gate: 'none', inputs, ops, writes, newNames: [] };
    const ok: CheckResult = { findings: [], coverage: [], passed: true };
    const txn = await runTransaction({ root: o.cwd, command: 'prepare', plan, before, beforeFindings: [], check: async () => ok, write: true, manifestPath, ...(o.hooks ? { hooks: o.hooks } : {}) });
    res.txn = txn;
    lap('write');
    if (txn.status !== 'applied') { res.status = 'aborted'; res.findings.push(...txn.findings); return res; }
    res.written = [...writes.keys()].sort(codePointCompare);
    const trailers = { 'Aspec-Ticket': ticket, 'Aspec-Target': T, 'Aspec-Delta': res.deltaDigest };
    res.trailers = trailers;
    const parents = strategy === 'merge-parent' && moved ? [H, T] : [H];
    if (o.noCommit) {
      // a later `git commit` records T as the second parent
      if (parents.length > 1) await git(o.cwd, ['merge', '-s', 'ours', '--no-commit', '--no-ff', T], { allowFail: true });
    } else {
      const msg = `${ticket}: prepare\n\n${Object.entries(trailers).map(([k, v]) => `${k}: ${v}`).join('\n')}\n`;
      res.commit = await commitPaths(o.cwd, res.written, parents, msg);
    }
    lap('commit');
    res.status = 'prepared';
    return res;
  } finally {
    for (const s of sides) s.store.close();
  }
}

/**
 * In-memory stamping without git (tests, tools): stamp `head` against `target` (B = T). Returns the new texts of the
 * tree files and the stamp plan.
 */
export async function stampInMemory(i: { target: Tree; head: Tree; ticket: string; config?: Partial<ChangeConfig> }): Promise<{ files: Map<RepoPath, string>; stamped: StampEntry[]; usesOnly: RepoPath[]; changeSet: ChangeSet }> {
  const cfg = changeConfig(i.config);
  const cs = await computeChangeSet(i.target, i.head, { stampEndpoints: cfg.stampEndpoints });
  const sp = planStamps({ merged: i.head, target: i.target, changeSet: cs, ticket: i.ticket, config: cfg });
  return { files: sp.writes, stamped: sp.stamped, usesOnly: sp.usesOnly, changeSet: cs };
}

