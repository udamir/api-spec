/**
 * E-74 reviewer study: migrations vs tree diffs (manual; Migrations design §13 E-74). Test cases derived from the row
 * ("reviewers judge the same MRs from migration plus preview vs from tree diffs: accuracy on 'which endpoints change and
 * how', time"): TC-E74-01 accuracy from migration plus preview, TC-E74-02 accuracy from tree diffs, TC-E74-03 time per
 * MR in both, TC-E74-04 the kill criterion. All manual (`it.todo`); the study kit (poc/E-74/study.md, poc/E-74/kit) is
 * generated and checked here.
 */
import { describe, it, expect } from 'vitest';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { buildStudyKit, derivedOnly, STUDY_TASKS, MR_LABEL } from '../bench/study.ts';
import { TASKS } from '../bench/tasks.ts';
import { measure, note, POC_ROOT } from '../lib.ts';

const E = 'E-74';
const KIT = join(POC_ROOT, 'E-74', 'kit');

describe('E-74 reviewer study: migrations vs tree diffs (manual)', () => {
  it('study kit: the same six MRs as migration plus generated preview and as entity-tree diffs, with a computed answer key', async () => {
    const keys = await buildStudyKit(KIT, ['migration', 'tree-entity']);
    expect(keys.map((k) => k.mr)).toEqual(STUDY_TASKS.map((t) => MR_LABEL[t]));
    const norm = (s: string) => s.replace(/\{[^}]*\}/g, '{}');
    for (const k of keys) {
      const t = TASKS.find((x) => x.id === k.task)!;
      expect(k.endpoints.map((e) => norm(e.endpoint)).sort()).toEqual([...t.expect.changed, ...t.expect.added].map(norm).sort());
      for (const f of [`${k.mr}-migration.yaml`, `${k.mr}-preview.md`, `${k.mr}-tree-entity.diff`]) expect(existsSync(join(KIT, 'mrs', f)), f).toBe(true);
    }
    measure(E, 'studyKit', keys.map((k) => ({ mr: k.mr, endpoints: k.endpoints.length, previewDerivedOnly: derivedOnly.get(k.mr) ?? [] })));
    const noisy = keys.filter((k) => (derivedOnly.get(k.mr) ?? []).length);
    if (noisy.length) note(E, `Study-kit finding (track G preview): ${noisy.map((k) => `${k.mr} lists ${derivedOnly.get(k.mr)!.length}`).join(', ')} endpoint(s) as "changed / annotation" with no change, because the applier's revision stamps (x-aspec-rev on the entity, which covers its views) reach their resolved bodies. A reviewer reading the preview sees endpoints that do not change; the preview should compare resolved bodies without derived metadata (or show those endpoints separately as "stamp only").`);
    note(E, 'KILL-CRITERION: not evaluated. "Reviewers do measurably worse with migrations than with tree edits" needs the manual study (poc/E-74/study.md; kit in poc/E-74/kit). The kit gives each reviewer the migration with its generated preview (the per-endpoint change report) for one half of the MRs and the raw entity-tree diff for the other half; the preview already names every affected endpoint with its classification, which the tree diff leaves to the reviewer (or to aspec review).');
  }, 600_000);

  it.todo('TC-E74-01 accuracy on "which endpoints change and how" from migration plus preview (manual: poc/E-74/study.md)');
  it.todo('TC-E74-02 accuracy on the same question from tree diffs (manual: poc/E-74/study.md)');
  it.todo('TC-E74-03 time per MR from migration plus preview and from tree diffs (manual: poc/E-74/study.md)');
  it.todo('TC-E74-04 kill criterion: reviewers do measurably worse with migrations than with tree diffs (manual: scoring in poc/E-74/study.md)');
});
