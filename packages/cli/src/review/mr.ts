/**
 * The MR report (AD §13.4), written by `aspec prepare` to `.aspec/mr/mr.md` and posted by CI: the verdict line and the
 * validation status, the migration (title, tag, changes grouped by file), the API diff sections 3 to 8 (one heading
 * level down, under `### API diff`), the changelog entry, and the validation summary with a link to the full report.
 */
import type { Migration } from '../migrate/index.ts';
import type { LevelCounts, ReportStatus } from '../report/index.ts';
import { entryBody } from './changelogMarkdown.ts';
import { reviewSections } from './diffMarkdown.ts';
import { code, listMd } from './md.ts';
import { entryChanges } from './models.ts';
import type { ChangelogEntry, DiffReport, Verdict } from './types.ts';

export interface CheckSummary {
  readonly status: ReportStatus;
  readonly exitCode: number;
  readonly counts: LevelCounts;
  /** Where the full validation report is (a CI artifact URL or a repository path) */
  readonly link?: string;
}

export interface MrReportInput {
  readonly verdict: Verdict;
  readonly migration?: Migration;
  readonly diff: DiffReport;
  readonly changelogEntry?: ChangelogEntry;
  readonly checkSummary: CheckSummary;
}

function countsText(counts: LevelCounts): string {
  return `E ${counts.E}, N ${counts.N}, W ${counts.W}, I ${counts.I}`;
}

function migrationLines(migration: Migration | undefined): string[] {
  if (migration === undefined) return ['### Migration', '', 'No migration in this change.'];
  const groups = migration.changes.map((group) => {
    const changes = group.delete === true ? ['delete'] : entryChanges(group);
    return `- ${code(group.file)}: ${listMd(changes, 10)}`;
  });
  return [`### Migration ${code(migration.tag)}: ${code(migration.title)}`, '', ...groups];
}

/** A link only for plain URLs and paths; anything else is shown as a code span. */
function linkMd(link: string): string {
  return /^(https?:\/\/)?[\w./#?=&%-]+$/.test(link) ? `[full report](${link})` : code(link);
}

function validationLines(summary: CheckSummary): string[] {
  return [
    '### Validation',
    '',
    `- Status: ${summary.status}, exit ${summary.exitCode}`,
    `- Findings: ${countsText(summary.counts)}`,
    ...(summary.link === undefined ? [] : [`- Full report: ${linkMd(summary.link)}`]),
  ];
}

/** A block of the diff one heading level down, so its sections nest under the report's `### API diff`. */
function nested(block: string): string {
  return block.replaceAll(/^(#+) /gm, '#$1 ');
}

function changelogLines(entry: ChangelogEntry | undefined): string[] {
  return ['### Changelog entry', '', ...(entry === undefined ? ['No changelog entry.'] : entryBody(entry))];
}

/** The MR report as Markdown. */
export function mrReport(input: MrReportInput): string {
  const { verdict, checkSummary } = input;
  const head = [
    '## aspec MR report',
    '',
    `**${verdict.text}** Validation: ${checkSummary.status} (${countsText(checkSummary.counts)}).`,
  ];
  const blocks = [
    head.join('\n'),
    migrationLines(input.migration).join('\n'),
    '### API diff',
    ...reviewSections(input.diff).map(nested),
    changelogLines(input.changelogEntry).join('\n'),
    validationLines(checkSummary).join('\n'),
  ];
  return `${blocks.join('\n\n')}\n`;
}
