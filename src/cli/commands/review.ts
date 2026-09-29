/**
 * `apicli review [<tree-dir>] --base <git-ref> [--head <git-ref>] [--report md|json|text[=<file>],…]` (HLD §5.5).
 * Review informs and never gates: exit 0 whenever a report is produced (also when it is partial), 2 on usage errors.
 * The `md` format is the review renderer (P-2 truncation, untrusted-content escaping), not the generic finding list.
 */
import { resolve } from 'node:path';
import type { Command } from 'commander';
import { renderJson } from '../../report/render.ts';
import { renderReviewMarkdown, reviewEnvelope, runReview, type ReviewReport } from '../../review/review.ts';
import { log, parseReportOption, UsageError, writeAtomic } from '../context.ts';
import type { Cli } from '../main.ts';

interface ReviewCliOpts { base?: string; head?: string; report?: string; mdMaxChars?: string; artifactUrl?: string; check?: boolean }

function text(r: ReviewReport): string {
  const lines = [`review: ${r.verdict.text}`];
  if (r.policy.length) lines.push(`policy and provenance: ${r.policy.length} item(s)${r.policyApprovalRequired ? ', code-owner approval required' : ''}`);
  if (r.upstream) lines.push(`upstream: ${r.upstream.verified ? 'verified' : 'unverified'}`);
  lines.push(`shared: ${r.shared.length}, copy groups: ${r.copyGroups.length}, operations: ${r.operations.length}, renames: ${r.renames.length}, merges: ${r.decisions.merges.length}`);
  lines.push(`check: ${r.checkStatus.newFindings.length} new, ${r.checkStatus.resolvedFindings.length} resolved finding(s)`);
  if (r.unclassified.length) lines.push(`WARNING: ${r.unclassified.length} unclassified change(s)`);
  return lines.join('\n') + '\n';
}

export async function reviewCommand(dir: string, o: ReviewCliOpts, args: string[]): Promise<number> {
  if (!o.base) throw new UsageError('--base <git-ref> is required');
  const targets = parseReportOption(o.report, ['json', 'md', 'text']);
  const r = await runReview({
    cwd: resolve(dir), base: o.base, ...(o.head ? { head: o.head } : {}),
    ...(o.mdMaxChars ? { mdMaxChars: Number(o.mdMaxChars) } : {}), ...(o.check === false ? { check: false } : {}),
  });
  for (const t of targets) {
    const out = t.format === 'json' ? renderJson(reviewEnvelope(r, args))
      : t.format === 'md' ? renderReviewMarkdown(r, { ...(o.artifactUrl ? { artifactUrl: o.artifactUrl } : {}) })
        : text(r);
    if (t.file) writeAtomic(resolve(t.file), out); else process.stdout.write(out);
  }
  return 0;
}

export function register(program: Command, cli: Cli): void {
  program.command('review [dir]').description('API-level review summary between two revisions (never gates)')
    .option('--base <ref>', 'base revision (in CI: the merge base with the target branch)')
    .option('--head <ref>', 'head revision (default: the working tree)')
    .option('--report <spec>', 'report formats: md|json|text[=file],…')
    .option('--md-max-chars <n>', 'maximum size of the md report (P-2)')
    .option('--artifact-url <url>', 'link to the complete report used when md is truncated')
    .option('--no-check', 'skip the check status section')
    .action(async (dir: string | undefined, o: ReviewCliOpts) => {
      try { process.exitCode = await reviewCommand(dir ?? '.', o, cli.args); } catch (e) {
        log((e as Error).message);
        process.exitCode = e instanceof UsageError ? 2 : 4;
      }
    });
}
