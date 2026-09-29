/**
 * `apicli merge`, `merge status`, `merge resolve` (HLD §6.5, §6.7, §9.4; DD §6.14.9). Track B wiring by the
 * integration step. The merge report has its own schema (`apispectree-merge-report/1`) with `json`, `md` and `text`
 * renderers. `merge` also reports MG-012 (sync-record divergence, HLD §3.3) from `detectSyncRecordDivergence`, which
 * `runMerge` does not call. When no git operation is in progress but a sync state exists (conflicts left by
 * `split --sync`), `merge`, `merge status` and `merge resolve` work on the sync conflicts.
 */
import { resolve } from 'node:path';
import type { Command } from 'commander';
import { runMerge, operationContext, unmergedEntries, type MergeRunResult } from '../../merge/tree.ts';
import { mergeResolve, mergeStatus, abortState, type ResolveResult } from '../../merge/resolve.ts';
import { prepareIde, restoreStages } from '../../merge/ide.ts';
import { mergeReportJson, mergeReportMarkdown, resolveCommands } from '../../merge/report.ts';
import { renderJson } from '../../report/render.ts';
import { detectSyncRecordDivergence, hasSyncState, syncStatus } from '../../split/sync/index.ts';
import type { Mg012Conflict } from '../../split/sync/mg012.ts';
import { loadManifest } from '../../layout/manifest.ts';
import { git } from '../../vcs/git.ts';
import type { Conflict, Take } from '../../merge/types.ts';
import { log, parseReportOption, UsageError, writeAtomic } from '../context.ts';
import type { Cli } from '../main.ts';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const TAKES: Take[] = ['current', 'incoming', 'both', 'base'];

interface MergeCliOpts { report?: string; onlyOpen?: boolean; stage?: boolean; prepareIde?: boolean; restoreStages?: boolean; abortState?: boolean; dir?: string }

function out(targets: { format: string; file?: string }[], render: (format: string) => string): void {
  for (const t of targets) {
    const text = render(t.format);
    if (t.file) writeAtomic(resolve(t.file), text); else process.stdout.write(text);
  }
}

async function treeRoot(cwd: string): Promise<string> {
  const top = (await git(cwd, ['rev-parse', '--show-toplevel'], { allowFail: true })).stdout.trim() || cwd;
  const mp = join(top, 'apispectree.yaml');
  const m = existsSync(mp) ? loadManifest(readFileSync(mp, 'utf8')).manifest : undefined;
  return (m?.layout.root ?? 'api').replace(/\/$/, '');
}

/** MG-012 conflicts as merge-report conflicts; resolved once the record file is no longer unmerged and parses. */
async function mg012Conflicts(cwd: string): Promise<{ conflicts: Conflict[]; findings: MergeRunResult['findings'] }> {
  const oc = await operationContext(cwd);
  if ('error' in oc) return { conflicts: [], findings: [] };
  const r = await detectSyncRecordDivergence(cwd, { root: await treeRoot(cwd), current: oc.revs.current, incoming: oc.revs.incoming });
  if (!r.conflicts.length) return { conflicts: [], findings: [] };
  const unmerged = new Set((await unmergedEntries(cwd)).map((u) => u.path));
  const top = (await git(cwd, ['rev-parse', '--show-toplevel'])).stdout.trim();
  const conflicts = r.conflicts.map((c: Mg012Conflict) => {
    let parses = false;
    try { JSON.parse(readFileSync(join(top, c.file), 'utf8')); parses = true; } catch { /* markers or missing */ }
    const resolved = parses && !unmerged.has(c.file);
    return {
      kind: 'conflict', rule: 'MG-012', id: c.id, file: c.file, identityPath: c.identityPath, validTakes: [], classification: { current: 'unclassified', incoming: 'unclassified' },
      state: resolved ? 'resolved' : 'open', values: { current: c.current, incoming: c.incoming },
      commands: c.choices.map((x) => `${x.command} && ${x.then} && git add ${c.file}`),
      detail: `sync-record divergence: keep one record (${c.choices.map((x) => `${x.take}: ${x.command}`).join('; ')}), then ${c.choices[0]!.then} or ${c.choices[1]!.then}, then git add ${c.file}`,
    } as unknown as Conflict;
  });
  return { conflicts, findings: r.findings };
}

function syncAsMerge(s: Awaited<ReturnType<typeof syncStatus>>): MergeRunResult {
  const conflicts = [...s.open, ...s.resolved].map((c) => ({ kind: 'conflict', classification: { current: 'unclassified', incoming: 'unclassified' }, ...c })) as unknown as Conflict[];
  return {
    exitCode: s.exitCode, exitReason: s.exitCode === 7 ? 'merge-conflicts' : 'success', message: `sync state ${s.key ?? ''}`.trim(), conflicts,
    groups: s.groups.map((g) => ({ id: g.id, origin: '', identityPath: '', rule: 'SP-002', members: g.members })), events: [], findings: [], renames: { current: [], incoming: [] }, notes: ['conflicts of an interrupted split --sync (no git operation in progress)'], staged: [], written: [],
  };
}

/** MG-012 is decided with git and a re-sync, not with `merge resolve` (the record is not an engine conflict). */
function commandsOf(c: Conflict): string[] {
  const own = (c as Conflict & { commands?: string[] }).commands;
  return c.rule === 'MG-012' && own ? own : resolveCommands(c);
}

function mergeText(r: MergeRunResult, onlyOpen: boolean): string {
  const lines: string[] = [];
  const cs = onlyOpen ? r.conflicts.filter((c) => c.state === 'open') : r.conflicts;
  const open = cs.filter((c) => c.state === 'open');
  lines.push(`merge: exit ${r.exitCode} (${r.exitReason})${r.message ? ` — ${r.message}` : ''}`);
  lines.push(`${open.length} open conflict(s), ${cs.length - open.length} resolved, ${r.findings.length} finding(s)`);
  for (const c of cs) {
    lines.push(`  ${c.state === 'open' ? 'OPEN' : 'done'} ${c.id} ${c.rule} ${c.file} ${c.identityPath || '(whole file)'}${c.groupId ? ` group ${c.groupId}` : ''}`);
    if (c.state === 'open') for (const cmd of commandsOf(c)) lines.push(`       ${cmd}`);
  }
  for (const n of r.notes) lines.push(`note: ${n}`);
  lines.push('Use --report json for values and classifications, --report md for the decision request to escalate.');
  return lines.join('\n') + '\n';
}

async function mergeCommand(cwd: string, o: MergeCliOpts, args: string[]): Promise<number> {
  const targets = parseReportOption(o.report, ['json', 'md', 'text']);
  const flags = [o.prepareIde, o.restoreStages, o.abortState].filter(Boolean).length;
  if (flags > 1) throw new UsageError('--prepare-ide, --restore-stages and --abort-state are exclusive');
  if (o.abortState) {
    const removed = await abortState(cwd);
    log(removed ? 'apicli merge state removed (git state untouched)' : 'no apicli merge state');
    return 0;
  }
  if (o.prepareIde || o.restoreStages) {
    const r = o.prepareIde ? await prepareIde(cwd) : await restoreStages(cwd);
    out(targets, (f) => (f === 'json' ? renderJson({ command: o.prepareIde ? 'merge --prepare-ide' : 'merge --restore-stages', arguments: args, ...r } as never) : `${r.message}\n${r.rewritten.map((p) => `  rewritten ${p}`).join('\n')}${r.skipped.map((s) => `\n  skipped ${s.path}: ${s.reason}`).join('')}\n`));
    return r.exitCode;
  }
  const oc = await operationContext(cwd);
  let r: MergeRunResult;
  if ('error' in oc && (await hasSyncState(cwd))) r = syncAsMerge(await syncStatus(cwd));
  else {
    r = await runMerge(cwd, { ...(o.stage ? { stage: true } : {}) });
    if (r.exitReason !== 'config') {
      const mg = await mg012Conflicts(cwd);
      if (mg.conflicts.length) {
        r.conflicts = [...r.conflicts, ...mg.conflicts];
        r.findings = [...r.findings, ...mg.findings.filter(() => mg.conflicts.some((c) => c.state === 'open'))];
        if (mg.conflicts.some((c) => c.state === 'open')) { r.exitCode = 7; r.exitReason = 'merge-conflicts'; }
      }
    }
  }
  if (r.exitReason === 'config' && r.message) log(r.message);
  const onlyOpen = !!o.onlyOpen;
  const json = () => {
    const j = mergeReportJson(r, { onlyOpen });
    j.conflicts = (j.conflicts as (Conflict & { commands: string[] })[]).map((c) => ({ ...c, commands: commandsOf(c) }));
    return renderJson({ ...j, arguments: args } as never);
  };
  out(targets, (f) => (f === 'json' ? json() : f === 'md' ? mergeReportMarkdown(r, { onlyOpen }) : mergeText(r, onlyOpen)));
  return r.exitCode;
}

function resolveText(r: ResolveResult): string {
  const lines = [`merge resolve: exit ${r.exitCode} — ${r.message}`, `resolved: ${r.resolved.join(', ') || 'none'}; open conflicts: ${r.open}`];
  for (const x of r.rejected ?? []) lines.push(`  rejected ${x.id}: ${x.reason}`);
  if (r.exitCode === 0) lines.push('No open conflicts: run apicli check, then git add the resolved files (or apicli merge --stage) and commit.');
  return lines.join('\n') + '\n';
}

export function register(program: Command, cli: Cli): void {
  // `merge status --report json`: without positional options, commander hands --report to the parent `merge`
  program.enablePositionalOptions();
  const merge = program.command('merge').enablePositionalOptions().description('tree-level merge after git stops: renames, deletions, post-merge check, conflict report')
    .option('--report <spec>', 'report formats: json|md|text[=file],… (md is the decision request for escalation)')
    .option('--only-open', 'list only open conflicts')
    .option('--stage', 'git add every tree file without open conflicts or markers')
    .option('--prepare-ide', 'rewrite index stages to canonical form for an IDE merge tool')
    .option('--restore-stages', 'restore the original index stages')
    .option('--abort-state', "remove apicli's merge state without touching git")
    .option('--dir <dir>', 'repository directory', '.')
    .action(async (o: MergeCliOpts) => {
      try { process.exitCode = await mergeCommand(resolve(o.dir ?? '.'), o, cli.args); } catch (e) {
        log((e as Error).message);
        process.exitCode = e instanceof UsageError ? 2 : 4;
      }
    });

  merge.command('status').description('open and resolved conflicts (exit 7 while any is open)')
    .option('--report <spec>', 'report formats: json|text[=file]')
    .option('--trailers', 'print the Apispectree-Decision commit trailers')
    .option('--dir <dir>', 'repository directory', '.')
    .action(async (o: { report?: string; trailers?: boolean; dir?: string }) => {
      try {
        const targets = parseReportOption(o.report, ['json', 'text']);
        const s = await mergeStatus(resolve(o.dir ?? '.'));
        if (o.trailers) { process.stdout.write(s.trailers.map((t) => t + '\n').join('')); process.exitCode = s.exitCode; return; }
        out(targets, (f) => (f === 'json'
          ? renderJson({ schema: 'apispectree-merge-status/1', command: 'merge status', arguments: cli.args, exitCode: s.exitCode, message: s.message ?? null, open: s.open.map((c) => ({ ...c, commands: resolveCommands(c) })), resolved: s.resolved, groups: s.groups, trailers: s.trailers } as never)
          : `merge status: ${s.open.length} open, ${s.resolved.length} resolved${s.message ? ` (${s.message})` : ''}\n${s.open.map((c) => `  OPEN ${c.id} ${c.rule} ${c.file} ${c.identityPath || '(whole file)'}\n${resolveCommands(c).map((x) => `       ${x}`).join('\n')}`).join('\n')}${s.open.length ? '\n' : ''}`));
        process.exitCode = s.exitCode;
      } catch (e) { log((e as Error).message); process.exitCode = e instanceof UsageError ? 2 : 4; }
    });

  merge.command('resolve <id>').description('apply a decision to a conflict or conflict group (exit 7 while conflicts remain)')
    .option('--take <side>', 'current|incoming|both|base')
    .option('--value-file <file>', 'YAML file with the resolved value')
    .option('--done', 'the conflict was resolved by editing the tree')
    .option('--report <spec>', 'report formats: json|text[=file]')
    .option('--dir <dir>', 'repository directory', '.')
    .action(async (id: string, o: { take?: string; valueFile?: string; done?: boolean; report?: string; dir?: string }) => {
      try {
        const targets = parseReportOption(o.report, ['json', 'text']);
        const n = [o.take !== undefined, o.valueFile !== undefined, !!o.done].filter(Boolean).length;
        if (n !== 1) throw new UsageError('give exactly one of --take, --value-file and --done');
        if (o.take !== undefined && !TAKES.includes(o.take as Take)) throw new UsageError(`--take takes ${TAKES.join('|')}`);
        const r = await mergeResolve(resolve(o.dir ?? '.'), id, { ...(o.take ? { take: o.take as Take } : {}), ...(o.valueFile ? { valueFile: resolve(o.valueFile) } : {}), ...(o.done ? { done: true } : {}) });
        out(targets, (f) => (f === 'json' ? renderJson({ schema: 'apispectree-merge-resolve/1', command: 'merge resolve', arguments: cli.args, ...r } as never) : resolveText(r)));
        process.exitCode = r.exitCode;
      } catch (e) { log((e as Error).message); process.exitCode = e instanceof UsageError ? 2 : 4; }
    });
}
