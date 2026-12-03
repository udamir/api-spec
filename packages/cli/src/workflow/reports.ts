/**
 * The MR reports of `prepare` (AD §9.5 step 4, §13.4) into `.aspec/mr/`: `diff.md`/`diff.json` (the API diff of the
 * prepared tree against the target tip, §13.1), `changelog.md` (this ticket's entry, §13.2), `check.md`/`check.json`
 * (the validation report, §13.3) and `mr.md` (the MR description combining them). The report envelopes are rendered by
 * the CLI's renderers, passed in as a hook (only the CLI depends on renderers).
 */
import type { Migration, Target } from '../migrate/index.ts';
import { buildReport, type Report, type RuleRegistry } from '../report/index.ts';
import {
  CHANGELOG_SCHEMA,
  diffSides,
  entryOf,
  loadSide,
  mrReport,
  renderChangelogMarkdown,
  renderDiffMarkdown,
  type Changelog,
  type DiffReport,
} from '../review/index.ts';
import { GitTreeStore, type FileStore } from '../store/index.ts';
import type { GitContext } from '../vcs/index.ts';

/** Where `prepare` writes the reports. */
export const MR_FOLDER = '.aspec/mr';

/** The report files, by name inside `MR_FOLDER`. */
export const MR_FILES = ['diff.md', 'diff.json', 'changelog.md', 'check.md', 'check.json', 'mr.md'] as const;

/** Renders a report envelope as Markdown or JSON (the CLI's renderers). */
export type RenderReport = (report: Report, format: 'md' | 'json') => string;

export interface ReportInput {
  readonly git: GitContext;
  readonly target: Target;
  /** The prepared tree (the migration applied on the target tip) */
  readonly store: FileStore;
  readonly migration: Migration;
  /** The `check --strict` report of the prepared tree, which passed */
  readonly check: Report;
  readonly rules: RuleRegistry;
  readonly render: RenderReport;
}

/**
 * The API diff of the prepared tree against the target tip. The check passed (RV-016 is an error), so section 2 says
 * every change is recorded.
 */
async function preparedDiff(input: ReportInput): Promise<DiffReport> {
  const store = await GitTreeStore.open(input.git, input.target.commit);
  try {
    const base = await loadSide(store, { rev: input.target.ref, commit: input.target.commit });
    const head = await loadSide(input.store, { rev: 'prepared' });
    return diffSides({ base, head, recorded: [] });
  } finally {
    await store.close();
  }
}

/** The report files (path inside the repository → text) and the diff. */
export async function mrFiles(input: ReportInput): Promise<{ files: Map<string, string>; diff: DiffReport }> {
  const { migration, check, target } = input;
  const diff = await preparedDiff(input);
  const entry = entryOf({ tag: migration.tag, diff, migration, single: true });
  const changelog: Changelog = {
    schema: CHANGELOG_SCHEMA,
    by: 'ticket',
    from: target.ref,
    to: migration.tag,
    entries: [entry],
    endpoints: [],
    models: [],
  };
  const diffReport = buildReport({
    command: 'diff',
    arguments: ['diff', '--base', target.ref, '--migration', migration.tag],
    informational: true,
    data: diff,
    rules: input.rules,
  });
  const checkSummary = {
    status: check.status,
    exitCode: check.exit.code,
    counts: check.counts.byLevel,
    link: 'check.md',
  };
  const texts: Readonly<Record<(typeof MR_FILES)[number], string>> = {
    'diff.md': renderDiffMarkdown(diff),
    'diff.json': input.render(diffReport, 'json'),
    'changelog.md': renderChangelogMarkdown(changelog),
    'check.md': input.render(check, 'md'),
    'check.json': input.render(check, 'json'),
    'mr.md': mrReport({ verdict: diff.verdict, migration, diff, changelogEntry: entry, checkSummary }),
  };
  return { files: new Map(MR_FILES.map((name) => [`${MR_FOLDER}/${name}`, texts[name]])), diff };
}
