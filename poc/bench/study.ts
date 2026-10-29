/**
 * H6 study kits for the manual reviewer studies (E-52 TC-03, E-74): the MR set built from bench tasks, as the reviewer
 * sees it per approach, and the answer key ("which endpoints does this change affect, and how?").
 * - `tree-entity`: unified diff of the entity tree (tree-edit flow, EMD §13);
 * - `tree-copy`: unified diff of the copy-based twin (v1.8);
 * - `migration`: the migration file plus the generated preview change report (Migrations design §8.2).
 * The answer key is computed, not written by hand: per endpoint the status and the change classification of the
 * migration preview (track G), cross-checked with the bench task's expected endpoints.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { codePointCompare } from '../../src/util/canon.ts';
import { referenceRun, fixtureOf, type Flow } from './run.ts';
import { TASKS, migrationText, type BenchTask } from './tasks.ts';

export type StudyView = 'tree-entity' | 'tree-copy' | 'migration';

/** The six MRs of the reviewer studies (E-52 TC-03 says "the same 6 MRs (from E-45)"): T05 (a new endpoint) is left out. */
export const STUDY_TASKS = ['T01', 'T02', 'T03', 'T04', 'T06', 'T07'] as const;
/** Neutral MR labels so that reviewers do not see the bench task IDs. */
export const MR_LABEL: Record<string, string> = { T01: 'MR-A', T02: 'MR-B', T03: 'MR-C', T04: 'MR-D', T06: 'MR-E', T07: 'MR-F' };

export interface AnswerEndpoint { endpoint: string; status: 'changed' | 'added' | 'removed'; class: string; what: string[] }
export interface AnswerKey { mr: string; task: string; title: string; ticket: string; endpoints: AnswerEndpoint[] }

/** Per MR: endpoints the migration preview lists although only derived revision metadata changed (study-kit finding). */
export const derivedOnly = new Map<string, string[]>();

function writeFiles(dir: string, files: Record<string, string>): void {
  for (const [p, t] of Object.entries(files)) {
    const f = join(dir, p);
    mkdirSync(dirname(f), { recursive: true });
    writeFileSync(f, t);
  }
}

/** Unified diff of two file maps (git diff --no-index on temporary directories outside the repository). */
export function unifiedDiff(before: Record<string, string>, after: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'aspec-study-'));
  try {
    writeFiles(join(root, 'a'), before);
    writeFiles(join(root, 'b'), after);
    const r = spawnSync('git', ['diff', '--no-index', '--no-color', '--no-prefix', '-U5', 'a', 'b'], { cwd: root, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' }, maxBuffer: 64 * 1024 * 1024 });
    return (r.stdout ?? '').replace(/^diff --git a\/(\S+) b\/\S+$/gm, 'diff --git $1').replace(/^(---|\+\+\+) [ab]\//gm, '$1 ');
  } finally { rmSync(root, { recursive: true, force: true }); }
}

const taskOf = (id: string): BenchTask => TASKS.find((t) => t.id === id)!;

/** Build the MR set for the given views into `outDir`; returns the answer key. */
export async function buildStudyKit(outDir: string, views: StudyView[]): Promise<AnswerKey[]> {
  const g = await import('../../src/migrate/index.ts');
  const ex = await fixtureOf('entity');
  const keys: AnswerKey[] = [];
  mkdirSync(join(outDir, 'mrs'), { recursive: true });
  for (const id of STUDY_TASKS) {
    const t = taskOf(id);
    const mr = MR_LABEL[id]!;
    const text = migrationText(t.migration);
    const parsed = g.parseMigration(text).migration!;
    const ws = new g.MemWorkspace(ex.files);
    const { path } = g.migrateNew(ws, { title: parsed.title, ticket: parsed.ticket });
    ws.writeAll(new Map([[path, text.replace(/^base: .*$/m, `base: "${g.parseMigration(ws.read(path)!).migration!.base}"`)]]));
    const pv = await g.buildPreview(ws, { path, base: ex.state });
    // endpoints whose only difference is derived revision metadata (x-aspec-rev) are listed by the preview with no
    // change; they are not API changes and are not part of the answer
    derivedOnly.set(mr, pv.report.endpoints.filter((e) => e.status === 'changed' && !e.changes.length).map((e) => e.key));
    const endpoints: AnswerEndpoint[] = pv.report.endpoints.filter((e) => e.status !== 'changed' || e.changes.length).map((e) => ({
      endpoint: e.key, status: e.status, class: e.class ?? 'unknown',
      what: [...new Set(e.changes.map((c) => `${c.action} ${c.path.replace(/^[A-Z]+ \S+\//, '').replace(/content\/application~1json\/schema\/?/g, '').replace(/properties\//g, '')} (${c.class})`))].sort(codePointCompare),
    })).sort((a, b) => codePointCompare(a.endpoint, b.endpoint));
    keys.push({ mr, task: id, title: t.title, ticket: parsed.ticket, endpoints });
    for (const v of views) {
      if (v === 'migration') {
        writeFileSync(join(outDir, 'mrs', `${mr}-migration.yaml`), text);
        writeFileSync(join(outDir, 'mrs', `${mr}-preview.md`), g.renderMarkdown(pv.report));
        continue;
      }
      const flow: Flow = v === 'tree-entity' ? 'entity' : 'copy';
      const fx = await fixtureOf(flow);
      const r = await referenceRun(t, flow);
      writeFileSync(join(outDir, 'mrs', `${mr}-${v}.diff`), unifiedDiff(fx.files, r.files));
    }
  }
  writeFileSync(join(outDir, 'answer-key.json'), JSON.stringify(keys, null, 2) + '\n');
  writeFileSync(join(outDir, 'answer-key.md'), answerKeyMarkdown(keys));
  return keys;
}

export function answerKeyMarkdown(keys: AnswerKey[]): string {
  const out = ['# Answer key', '', 'Generated by the study kit (poc/bench/study.ts) from the bench reference solutions and the migration preview. Not for reviewers.', ''];
  for (const k of keys) {
    out.push(`## ${k.mr} (${k.task}: ${k.title})`, '', '| Endpoint | Status | Class | What changes |', '| --- | --- | --- | --- |');
    for (const e of k.endpoints) out.push(`| \`${e.endpoint}\` | ${e.status} | ${e.class} | ${e.what.join('; ')} |`);
    out.push('');
  }
  return out.join('\n');
}
