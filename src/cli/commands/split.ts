/**
 * `apicli split <input> --out <dir>` (HLD §3.1, DD §6.13). Plans the tree in memory with `splitPlanner`, runs the
 * round-trip gate (mode `planned`), then writes the files through the journaled apply of the fix transaction and the
 * plain-split sync record `upstream/<source>.sync.json` (HLD §3.3). `--sync` delegates to `apicli sync`.
 * Plain split refuses an `--out` directory that already contains a tree.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import type { Command } from 'commander';
import { FsStore } from '../../store/store.ts';
import { loadManifest, withDefaults, type Manifest } from '../../layout/manifest.ts';
import { runSplitGate, splitPlanner } from '../../split/split.ts';
import { plainSplitRecord, runSync } from '../../split/sync/index.ts';
import { serializeSyncRecord } from '../../split/syncRecord.ts';
import { applyJournaled } from '../../txn/journal.ts';
import { makeFinding, type ExitCondition, type Finding } from '../../report/types.ts';
import { sha256 } from '../../util/canon.ts';
import { report, UsageError, writeAtomic } from '../context.ts';
import type { Cli } from '../main.ts';
import { syncData } from './sync.ts';

interface SplitCliOpts {
  out?: string; upgrade?: boolean; extractInline?: 'off' | 'objects' | 'all'; keepShared?: string; dropUnused?: boolean; dryRun?: boolean; report?: string;
  allowRemote?: boolean; asOf?: string; sync?: boolean; dir?: string; rebaseline?: boolean; baseFile?: string; match?: string[]; verifyRecord?: boolean; dialectCheck?: string;
}

/** Above this many files plain split writes atomically per file instead of through the fsync'ing journal. */
export const JOURNAL_MAX_FILES = 1000;

const SYNC_CONDITION: Record<number, ExitCondition> = { 0: 'success', 1: 'findings', 2: 'config', 3: 'missing', 7: 'merge-conflicts' };

/** True when `dir/<root>` holds at least one file (a tree would be overwritten). */
function hasTree(outAbs: string, root: string): boolean {
  // root at the manifest folder: a tree exists when its API files do (the manifest alone is not a tree)
  if (root === '') return ['openapi.yaml', 'shared', 'exports'].some((n) => existsSync(join(outAbs, n)));
  const r = join(outAbs, root);
  if (!existsSync(r)) return false;
  const walk = (d: string): boolean => readdirSync(d, { withFileTypes: true }).some((e) => (e.isDirectory() ? walk(join(d, e.name)) : true));
  return walk(r);
}

export async function splitCommand(input: string, o: SplitCliOpts, args: string[]) {
  if (!o.out) throw new UsageError('--out <tree-dir> is required (or use --sync)');
  const inputAbs = resolve(input);
  if (!existsSync(inputAbs)) return report({ command: 'split', arguments: args, findings: [], conditions: ['missing'], extra: { data: { message: `input not found: ${input}` } } });
  const outAbs = resolve(o.out);
  const mPath = join(outAbs, 'apispectree.yaml');
  let manifest: Partial<Manifest> | undefined;
  if (existsSync(mPath)) {
    const m = loadManifest(readFileSync(mPath, 'utf8'));
    if (!m.manifest) throw new UsageError(`${mPath} is not a valid manifest`);
    manifest = m.manifest;
  }
  const full = withDefaults({ name: manifest?.name ?? 'api', ...(manifest ?? {}) } as Partial<Manifest> & { name: string });
  const root = full.layout.root.replace(/\/$/, '');
  if (hasTree(outAbs, root)) throw new UsageError(`${join(o.out, root)} already contains a tree; plain split refuses to overwrite it (use split --sync to update a tree)`);
  const inputRaw = readFileSync(inputAbs);
  const r = await splitPlanner({ store: new FsStore(dirname(inputAbs)), entry: basename(inputAbs) }, {
    root,
    ...(manifest ? { manifest } : {}),
    ...(o.upgrade ? { upgrade: true } : {}),
    ...(o.extractInline ? { extractInline: o.extractInline } : {}),
    ...(o.keepShared ? { keepShared: o.keepShared.split(',').map((s) => s.trim()).filter(Boolean) } : {}),
    ...(o.dropUnused ? { dropUnused: true } : {}),
    ...(o.allowRemote ? { allowRemote: true } : {}),
    ...(o.asOf ? { asOf: o.asOf } : {}),
  });
  const findings: Finding[] = [...r.findings];
  const conditions: ExitCondition[] = [];
  const planned = r.planned.map((p) => ({ type: p.type, detail: p }));
  const stats = { operations: r.stats.operations, components: r.stats.components, files: r.stats.files, bytes: r.stats.bytes, largestCopyGroup: r.stats.largestCopyGroup };
  if (r.stopped) {
    if (!findings.some((f) => f.level === 'E')) findings.push(makeFinding({ rule: r.stopped.rule, level: 'E', file: input, template: 'split-stopped', text: `Split stopped: ${r.stopped.reason}` }));
    conditions.push('findings');
    return report({ command: 'split', arguments: args, findings, conditions, extra: { planned, data: { stopped: r.stopped, stats } } });
  }
  const gate = await runSplitGate(r);
  const gateData = gate ? { ok: gate.ok, mode: gate.mode, differences: gate.differences.slice(0, 50), differenceCount: gate.differences.length } : { skipped: 'compare module unavailable' };
  if (gate && !gate.ok) {
    // a gate failure is a planner defect, never a property of the input: exit 4, nothing written (HLD §3.2 step 10)
    return report({ command: 'split', arguments: args, findings, conditions: ['internal'], extra: { planned, data: { written: false, message: `the round-trip gate found ${gate.differences.length} difference(s); nothing was written`, gate: gateData, stats } } });
  }
  const source = full.split.source;
  const origin = relative(outAbs, inputAbs).split('\\').join('/');
  const recordPath = `${root ? root + '/' : ''}upstream/${source}.sync.json`;
  const writes = new Map<string, string | null>();
  for (const [p, t] of r.files) writes.set(p, t);
  writes.set(recordPath, serializeSyncRecord(plainSplitRecord(source, inputRaw, origin)));
  const files = [...writes.keys()].sort();
  // The journaled apply fsyncs every file: fine for small trees, minutes for a corpus contract (Asana: 8k files,
  // ~9 min on APFS). Plain split only creates files in an empty tree, so above the threshold each file is written
  // atomically (temp file + rename) without the journal; an interrupted split leaves a partial tree that the next
  // plain split refuses, and the report says which mode was used.
  const writeMode = writes.size <= JOURNAL_MAX_FILES ? 'journaled' : 'atomic';
  if (!o.dryRun) {
    if (writeMode === 'journaled') applyJournaled(outAbs, `split-${sha256(files.join('\n')).slice(0, 12)}`, 'split', 'planned', writes);
    else for (const f of files) writeAtomic(join(outAbs, f), writes.get(f)!);
  }
  return report({
    command: 'split', arguments: args, findings, conditions,
    extra: {
      planned,
      data: {
        written: !o.dryRun, writeMode, out: o.out, root, record: recordPath, files: files.length, stats, gate: gateData,
        copyGroups: r.copyGroups, placements: r.placements, exceptionsAdded: r.exceptionsAdded, demotions: r.demotions,
      },
    },
  });
}

export function register(program: Command, cli: Cli): void {
  program.command('split [input]').description('OpenAPI → ApiSpecTree: split a contract into a tree (or --sync an existing tree)')
    .option('--out <dir>', 'output directory (repository root; the tree goes under layout.root)')
    .option('--upgrade', 'accept OpenAPI 3.0.x input and convert it to 3.1')
    .option('--dialect-check <mode>', 'strict|warn (accepted; the POC planner always warns)')
    .option('--extract-inline <mode>', 'off|objects|all')
    .option('--keep-shared <names>', 'comma-separated component names to keep shared')
    .option('--drop-unused', 'drop components nothing references')
    .option('--allow-remote', 'fetch remote references once into the snapshot')
    .option('--as-of <date>', 'reference date for sharing-exception expiry')
    .option('--dry-run', 'run everything including the gate, write only the report')
    .option('--sync', 'update an existing tree from a new upstream contract (same as `apicli sync`)')
    .option('--dir <dir>', 'with --sync: repository directory', '.')
    .option('--rebaseline', 'with --sync: re-derive the base tree first')
    .option('--base-file <file>', 'with --sync: recover a lost base from the old upstream contract')
    .option('--match <pair...>', 'with --sync: settle an ambiguous match <base-file>=<tree-file>')
    .option('--verify-record', 'with --sync --dry-run: check the recorded post-sync tree digest')
    .option('--report <spec>', 'report formats: json|text|sarif|gitlab-codequality[=file],…')
    .action(async (input: string | undefined, o: SplitCliOpts) => {
      if (o.sync) {
        await cli.run('split --sync', o.report, async () => {
          const cwd = resolve(o.dir ?? '.');
          let inp = input;
          if (!inp) {
            const mp = join(cwd, 'apispectree.yaml');
            inp = existsSync(mp) ? loadManifest(readFileSync(mp, 'utf8')).manifest?.split.input : undefined;
          }
          if (!inp) throw new UsageError('no input: give <input> or set split.input in the manifest');
          if (o.verifyRecord && !o.dryRun) throw new UsageError('--verify-record needs --dry-run');
          const match = (o.match ?? []).map((m) => { const i = m.indexOf('='); if (i < 0) throw new UsageError(`--match needs <base-file>=<tree-file>: ${m}`); return [m.slice(0, i), m.slice(i + 1)] as [string, string]; });
          const r = await runSync({ cwd, input: inp, ...(o.baseFile ? { baseFile: o.baseFile } : {}), ...(match.length ? { match } : {}), ...(o.rebaseline ? { rebaseline: true } : {}), ...(o.dryRun ? { dryRun: true } : {}), ...(o.verifyRecord ? { verifyRecord: true } : {}) });
          return report({ command: 'split --sync', arguments: cli.args, findings: r.findings, conditions: [SYNC_CONDITION[r.exitCode] ?? 'internal'], extra: { data: syncData(r) } });
        });
        return;
      }
      await cli.run('split', o.report, async () => {
        if (!input) throw new UsageError('<input> is required');
        return splitCommand(input, o, cli.args);
      });
    });
}
