/**
 * `apicli bundle [<tree-dir>]` (HLD §4.1, DD §6.15): check first, then bundle every selected output and write the
 * output set atomically (`bundle.json` last). `--out <file>` writes exactly one output. Only `--refs internal` is
 * implemented in the POC.
 */
import { join, resolve } from 'node:path';
import type { Command } from 'commander';
import { ParseCache } from '../../layout/parseCache.ts';
import { defaultWorkers } from '../../layout/parsePool.ts';
import { bundleOutputs, verifyBundle, writeOutputSet, type OutputFile } from '../../bundle/bundle.ts';
import { runCheck } from '../../lint/check.ts';
import { PRIMARY_ENGINE } from '../../lint/runner.ts';
import type { ExitCondition, Finding } from '../../report/types.ts';
import { addEngineOption, addReportOptions, filtersOf, loadWorkspace, report, UsageError, writeAtomic, type CommonOpts } from '../context.ts';
import type { Cli } from '../main.ts';
import { ruleInfo } from './check.ts';

interface BundleCliOpts extends CommonOpts {
  outDir?: string; out?: string; output?: string; allof?: 'merge' | 'keep'; refs?: string; format?: 'yaml' | 'json';
  skipCheck?: boolean; verify?: boolean; sourcemap?: boolean; engine?: 'spectral' | 'redocly' | 'none';
}

const BLOCKING = (f: Finding) => f.level === 'E' || f.level === 'N';

function withExt(file: string, format: 'yaml' | 'json'): string {
  const stem = file.replace(/\.(ya?ml|json)$/, '');
  return `${stem}.${format === 'json' ? 'json' : 'yaml'}`;
}

export async function bundleCommand(dir: string, o: BundleCliOpts, args: string[]) {
  if (o.refs && o.refs !== 'internal') throw new UsageError(`--refs ${o.refs} is not implemented in the POC (only internal)`);
  if (o.allof && !['merge', 'keep'].includes(o.allof)) throw new UsageError('--allof takes merge|keep');
  if (o.format && !['yaml', 'json'].includes(o.format)) throw new UsageError('--format takes yaml|json');
  // the parse and lint caches of `check` (E-27): bundle runs the same check first
  const cacheDir = join(resolve(dir), '.apispectree', 'cache');
  const ws = await loadWorkspace(resolve(dir), undefined, { parseCache: new ParseCache(cacheDir), workers: defaultWorkers() });
  const m = ws.tree.manifest.bundle;
  const names = Object.keys(m.outputs).sort();
  let selected = o.output ? [o.output] : names;
  if (o.output && !m.outputs[o.output]) throw new UsageError(`unknown output ${o.output} (declared: ${names.join(', ')})`);
  if (o.out) {
    if (!o.output) selected = [m.outputs.render ? 'render' : names[0]!];
    if (selected.length !== 1) throw new UsageError('--out needs exactly one selected output');
  }
  const findings: Finding[] = [];
  const conditions: ExitCondition[] = [];
  // 1. check first (the full check; bundle's own pre-check covers the tree rules again)
  if (!o.skipCheck) {
    const chk = await runCheck(ws.tree, { engine: o.engine ?? PRIMARY_ENGINE, cacheDir });
    findings.push(...chk.findings);
    if (chk.findings.some(BLOCKING)) {
      return report({ command: 'bundle', arguments: args, findings, conditions, filters: filtersOf(o), sourceDigest: ws.sourceDigest, manifestDigest: ws.manifestDigest, extra: { data: { written: false, message: 'blocking check findings; nothing bundled (use --skip-check for a local preview)' } } });
    }
  }
  const outputs: OutputFile[] = [];
  const outRecords: { name: string; file: string; allof: string; format: string }[] = [];
  const seen = new Set(findings.map((f) => f.id));
  // one assembly/inlining pass shared by every selected output (E-27)
  const plans = selected.map((name) => {
    const decl = m.outputs[name]!;
    const allof = o.allof ?? decl.allof;
    const format = o.format ?? decl.format;
    return { name, decl, allof, format, opts: { allof, format, ...(o.skipCheck ? { skipCheck: true } : {}), stampSource: m.stampSource, stripExtensions: m.stripExtensions, removeUnusedAfterMerge: m.removeUnusedAfterMerge } };
  });
  const results = await bundleOutputs(ws.tree, plans.map((p) => p.opts));
  for (const [i, { name, decl, allof, format, opts }] of plans.entries()) {
    const b = results[i]!;
    for (const f of b.findings) if (!seen.has(f.id)) { seen.add(f.id); findings.push(f); }
    if (b.blocked) { conditions.push('findings'); continue; }
    if (o.verify) {
      const v = await verifyBundle(ws.tree, opts);
      for (const f of v.findings) findings.push(f);
      if (!v.identical) { conditions.push('findings'); continue; }
    }
    const file = withExt(decl.file, format);
    outputs.push({ name, file, text: b.text, ...(o.sourcemap || m.sourcemap ? { sourceMap: b.sourceMap(file) } : {}) });
    outRecords.push({ name, file, allof, format });
  }
  let written: string[] = [];
  if (!conditions.length && outputs.length) {
    if (o.out) {
      writeAtomic(resolve(o.out), outputs[0]!.text);
      written = [o.out];
    } else {
      const outDir = o.outDir ? resolve(o.outDir) : join(ws.dir, m.outDir);
      const w = await writeOutputSet(ws.tree, outDir, outputs, { sourceDigest: ws.sourceDigest });
      written = w.files.map((f) => join(o.outDir ?? m.outDir, f));
    }
  }
  return report({
    command: 'bundle', arguments: args, findings, conditions, filters: filtersOf(o), sourceDigest: ws.sourceDigest, manifestDigest: ws.manifestDigest,
    extra: { outputs: outRecords, data: { written, unchecked: !!o.skipCheck } },
  });
}

export function register(program: Command, cli: Cli): void {
  const cmd = program.command('bundle [dir]').description('ApiSpecTree → OpenAPI: check, then write the bundled outputs')
    .option('--out-dir <dir>', 'directory of all outputs (default: bundle.outDir, dist)')
    .option('--out <file>', 'write exactly one output (the render output by default) to <file>')
    .option('--output <name>', 'select one declared output (bundle.outputs)')
    .option('--allof <mode>', 'merge|keep (overrides the selected outputs)')
    .option('--refs <mode>', 'internal (inline|keep-files are not in the POC)')
    .option('--format <fmt>', 'yaml|json (overrides the selected outputs)')
    .option('--sourcemap', 'write <output>.map.json next to each output')
    .option('--skip-check', 'bundle despite blocking findings; marks the output x-apispectree-unchecked')
    .option('--verify', 'bundle twice and fail with BD-005 when the bytes differ');
  addEngineOption(addReportOptions(cmd)).action(async (dir: string | undefined, o: BundleCliOpts) => {
    await cli.run('bundle', o.report, () => bundleCommand(dir ?? '.', o, cli.args), { rules: ruleInfo() });
  });
}
