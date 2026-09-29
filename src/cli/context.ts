/**
 * Shared CLI plumbing (DD §6.19): `--report` parsing, report writing (atomic files, one stdout format), logging to
 * stderr, workspace loading, common filter options. Commands return a Report; the entry renders and exits.
 */
import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { Option, type Command } from 'commander';
import { FsStore, sourceDigest, type FileStore } from '../store/store.ts';
import { loadTree, type LoadOptions, type Tree } from '../layout/tree.ts';
import { sha256 } from '../util/canon.ts';
import { buildReport, type BuildReportInput, type Report, type ReportFilters } from '../report/envelope.ts';
import { render, REPORT_FORMATS, type ReportFormat } from '../report/render.ts';
import type { Level } from '../report/types.ts';

export interface ReportTarget { format: ReportFormat; file?: string }

export class UsageError extends Error {}

/** `format[=file],…`; at most one format without a file (stdout). Default `text` on stdout. */
export function parseReportOption(spec: string | undefined, allowed: ReportFormat[] = REPORT_FORMATS.filter((f) => f !== 'md')): ReportTarget[] {
  if (!spec) return [{ format: 'text' }];
  const out: ReportTarget[] = [];
  for (const part of spec.split(',')) {
    const [f, file] = part.split('=') as [string, string | undefined];
    if (!allowed.includes(f as ReportFormat)) throw new UsageError(`unknown report format: ${f}`);
    out.push({ format: f as ReportFormat, ...(file ? { file } : {}) });
  }
  if (out.filter((t) => !t.file).length > 1) throw new UsageError('at most one report format may go to stdout');
  return out;
}

export function log(msg: string): void { process.stderr.write(`apicli: ${msg}\n`); }

export function writeAtomic(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.apicli-tmp`;
  writeFileSync(tmp, content);
  renameSync(tmp, path);
}

export interface CommonOpts {
  report?: string;
  file?: string[];
  operation?: string[];
  level?: string;
  maxFindings?: string;
}

export function addReportOptions(cmd: Command): Command {
  return cmd
    .option('--report <spec>', 'report formats: json|text|sarif|gitlab-codequality[=file],…')
    .option('--file <glob...>', 'report filter: primary or related location matches')
    .option('--operation <operationId...>', 'report filter: finding belongs to the operation')
    .option('--level <levels>', 'report filter: E,N,W,I')
    .option('--max-findings <n>', 'report filter: maximum number of listed findings');
}

export function addEngineOption(cmd: Command): Command {
  return cmd.addOption(new Option('--engine <name>', 'lint engine').choices(['spectral', 'redocly', 'none']).default('redocly'));
}

export function filtersOf(o: CommonOpts): ReportFilters {
  return {
    ...(o.file?.length ? { file: o.file } : {}),
    ...(o.operation?.length ? { operation: o.operation } : {}),
    ...(o.level ? { level: o.level.split(',') as Level[] } : {}),
    ...(o.maxFindings !== undefined ? { maxFindings: Number(o.maxFindings) } : {}),
  };
}

export interface Workspace { dir: string; store: FileStore; tree: Tree; sourceDigest: string; manifestDigest: string }

export async function loadWorkspace(dir: string, store?: FileStore, opts: LoadOptions = {}): Promise<Workspace> {
  const s = store ?? new FsStore(resolve(dir));
  const tree = await loadTree(s, opts);
  const m = await s.read(tree.manifestPath);
  return { dir: resolve(dir), store: s, tree, sourceDigest: await sourceDigest(s, tree.root, tree.manifestPath), manifestDigest: m ? sha256(m) : '' };
}

export function report(i: BuildReportInput): Report { return buildReport(i); }

/** Render and write the report(s); returns the exit code. */
export function emit(r: Report, targets: ReportTarget[], rules?: { id: string; title: string; level: string }[]): number {
  for (const t of targets) {
    const text = render(r, t.format, { ...(rules ? { rules } : {}) });
    if (t.file) writeAtomic(resolve(t.file), text);
    else process.stdout.write(text);
  }
  return r.exitCode;
}

/** Usage and configuration errors are reports too (exit 2). */
export function usageReport(command: string, args: string[], message: string): Report {
  log(message);
  return buildReport({ command, arguments: args, findings: [], conditions: ['config'] });
}
