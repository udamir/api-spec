/**
 * E-52 Control Plane decisions and reviewer study (manual; Entity-Model POC Tasks E-52). Every test case is a manual
 * study (`it.todo`); the study kit (poc/E-52/study.md) is generated and checked here:
 * - the MR set of TC-E52-03: six bench MRs as unified diffs of the entity tree and of the copy twin, with the answer key;
 * - the decision sheets of TC-E52-01 and TC-E52-02 from track M's inference report.
 */
import { describe, it, expect } from 'vitest';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildStudyKit, STUDY_TASKS, MR_LABEL } from '../bench/study.ts';
import { TASKS } from '../bench/tasks.ts';
import { readInferenceReport, entitySheet, differenceSheet } from './sheets.ts';
import { measure, note, POC_ROOT, REPO_ROOT } from '../lib.ts';

const E = 'E-52';
const KIT = join(POC_ROOT, 'E-52', 'kit');
const REPORT = join(REPO_ROOT, 'test/fixtures/cbridge-entity/inference-report.json');

describe('E-52 Control Plane decisions and reviewer study (manual)', () => {
  it('study kit: MR set (entity tree and copy twin diffs) with a computed answer key, and decision sheets from the inference report', async () => {
    const keys = await buildStudyKit(KIT, ['tree-entity', 'tree-copy']);
    expect(keys.map((k) => k.mr)).toEqual(STUDY_TASKS.map((t) => MR_LABEL[t]));
    for (const k of keys) {
      const t = TASKS.find((x) => x.id === k.task)!;
      const norm = (s: string) => s.replace(/\{[^}]*\}/g, '{}');
      expect(k.endpoints.map((e) => norm(e.endpoint)).sort(), `${k.mr}: answer key = the bench task's expected endpoints`).toEqual([...t.expect.changed, ...t.expect.added].map(norm).sort());
      for (const v of ['tree-entity', 'tree-copy']) expect(existsSync(join(KIT, 'mrs', `${k.mr}-${v}.diff`))).toBe(true);
    }
    const r = readInferenceReport(REPORT);
    mkdirSync(join(KIT, 'sheets'), { recursive: true });
    if (r) {
      writeFileSync(join(KIT, 'sheets', 'entities.md'), entitySheet(r));
      writeFileSync(join(KIT, 'sheets', 'differences.md'), differenceSheet(r));
    } else note(E, 'The inference report of track M (test/fixtures/cbridge-entity/inference-report.json) was not available; the TC-E52-01/02 sheets were not generated.');
    measure(E, 'studyKit', { mrs: keys.map((k) => ({ mr: k.mr, endpoints: k.endpoints.length, classes: [...new Set(k.endpoints.map((e) => e.class))] })), sheets: r ? { entities: r.entities?.length ?? 0, entityFieldDifferences: r.conflicts?.length ?? 0, inFolderDifferences: r.folderConflicts?.length ?? 0 } : null });
    if (r) note(E, `Study kit: the decision sheets list ${r.entities?.length ?? 0} inferred entities and ${(r.conflicts?.length ?? 0)} entity-field plus ${(r.folderConflicts?.length ?? 0)} in-folder differences (the EMD and the task text count 65 differences; the sheets follow track M's report).`);
    note(E, 'KILL-CRITERION: not evaluated. "Reviewers miss affected endpoints more often on the entity tree than on the copy tree" needs the manual reviewer study (TC-E52-03) with the kit in poc/E-52/kit and the procedure in poc/E-52/study.md. Automated proxy (E-45 reference runs, E-50 TC-04): aspec review lists every affected endpoint of each bench MR on both trees and of the 500-operation hot-entity change.');
  }, 600_000);

  it.todo('TC-E52-01 the Control Plane team reviews the inferred entity list and views and agrees or corrects them (manual: poc/E-52/kit/sheets/entities.md)');
  it.todo('TC-E52-02 each inferred difference is decided as deliberate (tightening or override) or bug (fix); time per decision recorded (manual: poc/E-52/kit/sheets/differences.md)');
  it.todo('TC-E52-03 reviewer study: 3 to 5 reviewers review the same 6 MRs on both trees, timed, answering "which endpoints does this change affect, and how?" (manual: poc/E-52/study.md, kit in poc/E-52/kit/mrs)');
  it.todo('TC-E52-04 the team confirms that the model describes API resources, not storage (EMD §10.5), on 3 sample entities with storage differences (manual: poc/E-52/study.md §4)');
  it.todo('TC-E52-05 code-owner assignment for model/ agreed (manual: poc/E-52/study.md §5)');
});
