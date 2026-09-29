/** `apicli impact (<file>… | --since <git-ref>) [--report json|md|text]` (HLD §5.1, DD §6.17.6). */
import { resolve } from 'node:path';
import type { Command } from 'commander';
import { buildReport } from '../../report/envelope.ts';
import { renderJson } from '../../report/render.ts';
import { mdInlineCode } from '../../report/sanitize.ts';
import { runImpact, type ImpactReport } from '../../review/review.ts';
import { log, parseReportOption, UsageError, writeAtomic } from '../context.ts';
import type { Cli } from '../main.ts';

interface ImpactCliOpts { since?: string; head?: string; dir?: string; report?: string }

function md(r: ImpactReport): string {
  const out = ['## Impact', ''];
  for (const it of r.items) {
    out.push(`- ${mdInlineCode(it.file)} (${it.status}): ${it.classification.overall ?? 'no API change'}`);
    for (const o of it.operations) out.push(`  - ${mdInlineCode(o.operationId)} (${o.useClasses.join('/')}): ${o.class}`);
    if (it.copies.length) out.push(`  - copies: ${it.copies.map((c) => `${mdInlineCode(c.file)}${c.updated ? '' : ' (not updated)'}`).join(', ')}`);
    if (it.derived.length) out.push(`  - derived: ${it.derived.map((c) => `${mdInlineCode(c.file)}${c.updated ? '' : ' (derived, not updated)'}`).join(', ')}`);
  }
  for (const l of r.local) out.push(`- ${mdInlineCode(l.file)}: operation ${mdInlineCode(l.operationId)} only`);
  return out.join('\n') + '\n';
}

function text(r: ImpactReport): string {
  const out: string[] = [];
  for (const it of r.items) out.push(`${it.file}: ${it.classification.overall ?? 'no API change'}; ${it.operations.map((o) => `${o.operationId} (${o.class})`).join(', ') || 'no operations'}`);
  for (const l of r.local) out.push(`${l.file}: ${l.operationId}`);
  return out.join('\n') + '\n';
}

export async function impactCommand(files: string[], o: ImpactCliOpts, args: string[]): Promise<number> {
  if (!files.length && !o.since) throw new UsageError('give files or --since <git-ref>');
  const targets = parseReportOption(o.report, ['json', 'md', 'text']);
  const r = await runImpact({ cwd: resolve(o.dir ?? '.'), ...(files.length ? { files } : {}), ...(o.since ? { since: o.since } : {}), ...(o.head ? { head: o.head } : {}) });
  for (const t of targets) {
    const s = t.format === 'json' ? renderJson(buildReport({ command: 'impact', arguments: args, findings: [], informOnly: true, extra: { changes: r.items, data: r } })) : t.format === 'md' ? md(r) : text(r);
    if (t.file) writeAtomic(resolve(t.file), s); else process.stdout.write(s);
  }
  return 0;
}

export function register(program: Command, cli: Cli): void {
  program.command('impact [files...]').description('operations reached by changed shared files')
    .option('--since <ref>', 'changed files since <ref> (default base for files: HEAD)')
    .option('--head <ref>', 'head revision (default: the working tree)')
    .option('--dir <dir>', 'tree directory', '.')
    .option('--report <spec>', 'report formats: json|md|text[=file],…')
    .action(async (files: string[], o: ImpactCliOpts) => {
      try { process.exitCode = await impactCommand(files ?? [], o, cli.args); } catch (e) {
        log((e as Error).message);
        process.exitCode = e instanceof UsageError ? 2 : 4;
      }
    });
}
