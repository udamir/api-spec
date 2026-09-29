/** `apicli check` (HLD §5.1). Never writes the tree (the cache under .apispectree/cache is not tree content). */
import { join, resolve } from 'node:path';
import type { Command } from 'commander';
import { GitIndexStore } from '../../store/store.ts';
import { runCheck } from '../../lint/check.ts';
import { ParseCache } from '../../layout/parseCache.ts';
import { defaultWorkers } from '../../layout/parsePool.ts';
import { defaultRegistry } from '../../lint/check.ts';
import { changedFiles, changeTimes, resolveAsOf, VcsUsageError } from '../../vcs/date.ts';
import type { ExitCondition } from '../../report/types.ts';
import type { Report } from '../../report/envelope.ts';
import { addEngineOption, addReportOptions, filtersOf, loadWorkspace, report, UsageError, type CommonOpts } from '../context.ts';
import type { Cli } from '../main.ts';
import { PRIMARY_ENGINE } from '../../lint/runner.ts';

interface CheckOpts extends CommonOpts {
  strict?: boolean; rules?: string; changedSince?: string; staged?: boolean; asOf?: string; target?: string; cache?: boolean; engine?: 'spectral' | 'redocly' | 'none';
}

export function ruleInfo() { return defaultRegistry().all().map((r) => ({ id: r.id, title: r.title, level: r.level })); }

export async function checkCommand(dir: string, o: CheckOpts, args: string[]): Promise<Report> {
  if (o.changedSince && o.staged) throw new UsageError('--changed-since and --staged are exclusive');
  if (o.asOf && o.target) throw new UsageError('--as-of and --target are exclusive');
  const abs = resolve(dir);
  let asOf;
  try { asOf = await resolveAsOf({ cwd: abs, ...(o.asOf ? { asOf: o.asOf } : {}), ...(o.target ? { target: o.target } : {}) }); } catch (e) {
    if (e instanceof VcsUsageError) throw new UsageError(e.message);
    throw e;
  }
  let store;
  let changed: string[] | undefined;
  let changedSince: Record<string, number> | undefined;
  if (o.staged || o.changedSince) {
    let ch;
    try { ch = await changedFiles(abs, { ...(o.changedSince ? { since: o.changedSince } : {}), ...(o.staged ? { staged: true } : {}) }); } catch (e) {
      if (e instanceof VcsUsageError) throw new UsageError(e.message);
      throw e;
    }
    changed = ch.changed;
    if (o.staged) {
      const idx = new GitIndexStore(abs);
      if (await idx.hasUnmerged()) { idx.close(); throw new UsageError(`the index has unmerged entries (${idx.unmerged.length}); resolve them with \`apicli merge\` first`); }
      store = idx;
    }
    changedSince = await changeTimes(abs, changed.filter((p) => !ch.deleted.includes(p)), o.changedSince);
  }
  // the parse cache shares the lint cache's directory and its --no-cache switch (E-27)
  const ws = await loadWorkspace(abs, store, { workers: defaultWorkers(), ...(o.cache === false ? {} : { parseCache: new ParseCache(join(abs, '.apispectree', 'cache')) }) });
  const r = await runCheck(ws.tree, {
    strict: !!o.strict || ws.tree.manifest.lint.strict,
    asOf: asOf.date,
    engine: o.engine ?? PRIMARY_ENGINE,
    ...(o.rules ? { rules: o.rules.split(',') } : {}),
    ...(changed ? { changedFiles: changed } : {}),
    ...(changedSince ? { changedSince } : {}),
    ...(o.cache === false ? { noCache: true } : {}),
    cacheDir: join(abs, '.apispectree', 'cache'),
  });
  (store as GitIndexStore | undefined)?.close?.();
  const conditions: ExitCondition[] = [];
  if (r.incomplete) conditions.push('incomplete');
  if (r.internalDefects?.length) conditions.push('internal');
  return report({
    command: 'check', arguments: args, findings: r.findings, coverage: r.coverage, strict: !!o.strict || ws.tree.manifest.lint.strict,
    conditions, asOf, sourceDigest: ws.sourceDigest, manifestDigest: ws.manifestDigest, filters: filtersOf(o),
  });
}

export function register(program: Command, cli: Cli): void {
  const cmd = program.command('check [dir]').description('validate, lint and check normalization (never writes)')
    .option('--strict', 'warnings block')
    .option('--rules <sel>', 'rule selectors: TR-003, NM-*, TR')
    .option('--changed-since <ref>', 'report findings for files changed since <ref>')
    .option('--staged', 'check the staged content (index)')
    .option('--as-of <date>', 'reference date for expiries')
    .option('--target <ref>', 'use the later of HEAD and <ref> committer dates')
    .option('--no-cache', 'do not use the incremental cache');
  addEngineOption(addReportOptions(cmd)).action(async (dir: string | undefined, o: CheckOpts) => {
    await cli.run('check', o.report, () => checkCommand(dir ?? '.', o, cli.args), { rules: ruleInfo() });
  });
}
