import { beforeAll, describe, expect, it } from 'vite-plus/test';
import { normalized, reviewHistory, type ReviewHistory } from '../support/review.ts';
import { parseMigration } from '../../src/migrate/index.ts';
import {
  buildChangelog,
  diffSides,
  loadRevision,
  mrReport,
  type DiffReport,
  type MrReportInput,
} from '../../src/review/index.ts';

describe('mrReport', () => {
  let history: ReviewHistory;
  let diff: DiffReport;
  let input: MrReportInput;

  beforeAll(async () => {
    history = await reviewHistory();
    diff = diffSides({
      base: await loadRevision(history.repo, history.shop2),
      head: await loadRevision(history.repo, history.shop3),
    });
    const migration = parseMigration(history.trees.shop3['migrations/SHOP-3.yaml'] ?? '').migration;
    const changelog = await buildChangelog({ cwd: history.repo.dir, by: 'ticket', migration: 'SHOP-3' });
    input = {
      verdict: diff.verdict,
      ...(migration === undefined ? {} : { migration }),
      diff,
      ...(changelog.entries[0] === undefined ? {} : { changelogEntry: changelog.entries[0] }),
      checkSummary: { status: 'passed', exitCode: 0, counts: { E: 0, N: 0, W: 1, I: 0 }, link: '.aspec/mr/check.md' },
    };
  });

  it('renders the verdict, the migration, sections 3 to 8, the changelog entry and the validation (golden)', async () => {
    await expect(normalized(mrReport(input), history)).toMatchFileSnapshot('./__golden__/mr.md');
  });

  it('nests the diff sections under the API diff heading', () => {
    const lines = mrReport(input).split('\n');
    const at = lines.indexOf('### API diff');
    expect(lines.slice(at, at + 3)).toEqual(['### API diff', '', '#### 3. Policy and provenance']);
    expect(lines.filter((line) => /^### \d/.test(line))).toEqual([]);
    expect(lines).toContain('#### 6. Endpoints');
    expect(lines.filter((line) => line.startsWith('##### '))).not.toEqual([]);
  });

  it('renders without a migration or changelog entry, and never links unusual text', () => {
    const text = mrReport({
      verdict: diff.verdict,
      diff,
      checkSummary: {
        status: 'failed',
        exitCode: 1,
        counts: { E: 1, N: 0, W: 0, I: 0 },
        link: 'javascript:alert(1) x',
      },
    });
    expect(text).toContain('No migration in this change.');
    expect(text).toContain('No changelog entry.');
    expect(text).toContain('- Full report: `javascript:alert(1) x`');
    const bare = mrReport({
      verdict: diff.verdict,
      diff,
      checkSummary: { status: 'passed', exitCode: 0, counts: { E: 0, N: 0, W: 0, I: 0 } },
    });
    expect(bare).not.toContain('Full report');
    const linked = mrReport({
      ...input,
      checkSummary: { ...input.checkSummary, link: 'https://ci.example/job/1/check.md' },
    });
    expect(linked).toContain('[full report](https://ci.example/job/1/check.md)');
  });
});
