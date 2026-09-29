import { describe, it, expect, afterAll } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { parse as parseYamlText } from 'yaml';
import { REPO_ROOT, note, tempDir, rmDir } from '../lib.ts';
import { GitSandbox, withEnv } from '../../test/harness/gitSandbox.ts';
import { sampleTreeFiles } from '../../test/harness/sampleTree.ts';
import { initRepoFiles } from '../../src/vcs/install.ts';
import { runMerge } from '../../src/merge/tree.ts';
import { mergeReportMarkdown } from '../../src/merge/report.ts';
import { serializeValue } from '../../src/yaml/serialize.ts';
// @ts-expect-error plain .mjs CI scripts without declarations
import { evaluateGate, main as gateMain } from '../../templates/ci/decision-gate.mjs';
// @ts-expect-error plain .mjs CI scripts without declarations
import { upsertNote, markerLine } from '../../templates/ci/post-note.mjs';

const rec = (f: string) => JSON.parse(readFileSync(join(REPO_ROOT, 'poc/E-29/recorded', f), 'utf8'));
const tpl = parseYamlText(readFileSync(join(REPO_ROOT, 'templates/ci/gitlab-ci.yml'), 'utf8'), { merge: true }) as Record<string, any>; // GitLab resolves YAML merge keys
const HEAD1 = '1111111111111111111111111111111111111111';
const HEAD2 = '2222222222222222222222222222222222222222';
const tmp: string[] = [];
afterAll(() => {
  for (const d of tmp) rmDir(d);
  note('E-29', 'No GitLab sandbox is available in this environment: live-pipeline cases (Code Quality annotations, merged-results and merge-train pipelines, artifacts, sync-verify) are pending; the template is validated statically and decision-gate/post-note run against recorded GitLab API responses (poc/E-29/recorded).');
  note('E-29', 'GitLab approvals do not record the head they approve; decision-gate therefore requires the project setting reset_approvals_on_push for policy approvals, and fails when the pipeline or review.json was produced for another head than the MR head (stale pipeline).');
  note('E-29', 'merge-check runs only in detached MR pipelines: GitLab falls back from merged-results to a detached pipeline when the MR conflicts with its target, so no extra API call is needed to detect conflicts.');
});

/** fetch stub over recorded responses, logging calls */
function stubFetch(routes: Record<string, unknown>, log: { method: string; url: string; body?: string }[] = []) {
  return async (url: string, init: { method?: string; body?: string } = {}) => {
    log.push({ method: init.method ?? 'GET', url, ...(init.body ? { body: init.body } : {}) });
    const path = url.replace('https://gitlab.example/api/v4', '').replace(/\?.*$/, '');
    const key = `${init.method ?? 'GET'} ${path}`;
    const hit = Object.entries(routes).find(([k]) => k === key);
    if (!hit) return { ok: false, status: 404, json: async () => ({}) };
    const v = typeof hit[1] === 'function' ? (hit[1] as (b?: string) => unknown)(init.body) : hit[1];
    return { ok: true, status: 200, json: async () => v };
  };
}

describe('E-29 CI template and gates', () => {
  it.skip('TC-E29-01 MR with findings: lint job fails; Code Quality annotations on the MR diff at tree lines (pending: needs a live GitLab sandbox project)', () => {});
  it('TC-E29-01a (static) lint job runs check --strict with the gitlab-codequality report and publishes it as a Code Quality report', () => {
    const j = tpl.lint;
    expect(j.script.join('\n')).toContain('check --strict --target "$APICLI_TARGET_SHA" --report gitlab-codequality=gl-code-quality.json,json=check.json');
    expect(j.artifacts.reports.codequality).toBe('gl-code-quality.json');
    expect(j.artifacts.when).toBe('always');
  });

  it.skip('TC-E29-02 MR pipeline type is merged-results (pending: needs a live GitLab project with merged results pipelines enabled)', () => {});
  it('TC-E29-02a (static) every MR job runs on merge_request_event pipelines (merged results when enabled); setup notes require merged results and merge trains', () => {
    for (const j of ['lint', 'bundle', 'review', 'decision-gate']) expect(tpl[j].rules[0].if).toBe('$CI_PIPELINE_SOURCE == "merge_request_event"');
    const raw = readFileSync(join(REPO_ROOT, 'templates/ci/gitlab-ci.yml'), 'utf8');
    expect(raw).toContain('Merged results pipelines');
    expect(raw).toContain('Merge trains');
  });

  it.skip('TC-E29-03 bundle job: artifacts uploaded; --verify passes (pending: needs a live GitLab runner and the full CLI bundle)', () => {});
  it('TC-E29-03a (static) bundle job runs bundle --verify and uploads dist/', () => {
    expect(tpl.bundle.script.join('\n')).toContain('bundle --out-dir dist --verify');
    expect(tpl.bundle.artifacts.paths).toEqual(['dist/']);
  });

  it('TC-E29-04 two pushes: review comment created, then updated (not duplicated)', async () => {
    const notes: { id: number; body: string }[] = [{ id: 1, body: 'LGTM' }];
    const log: { method: string; url: string; body?: string }[] = [];
    const base = '/projects/7/merge_requests/42/notes';
    const routes = {
      [`GET ${base}`]: () => notes,
      [`POST ${base}`]: (b?: string) => { const n = { id: 100 + notes.length, body: JSON.parse(b!).body }; notes.push(n); return n; },
      [`PUT ${base}/101`]: (b?: string) => { notes.find((n) => n.id === 101)!.body = JSON.parse(b!).body; return notes[1]; },
    };
    const o = { apiBase: 'https://gitlab.example/api/v4', project: '7', iid: '42', token: 't', marker: 'apispectree:review', fetchImpl: stubFetch(routes, log) };
    const r1 = await upsertNote({ ...o, body: '## Review (push 1)' });
    const r2 = await upsertNote({ ...o, body: '## Review (push 2)' });
    expect(r1).toEqual({ action: 'created', noteId: 101 });
    expect(r2).toEqual({ action: 'updated', noteId: 101 });
    expect(notes.filter((n) => n.body.startsWith(markerLine('apispectree:review'))).length).toBe(1);
    expect(notes[1]!.body).toContain('push 2');
    expect(log.map((l) => l.method)).toEqual(['GET', 'POST', 'GET', 'PUT']);
    expect(tpl.review.script.join('\n')).toContain('post-note.mjs --marker apispectree:review');
  });

  it('TC-E29-05 needs-decision label set: decision-gate fails', () => {
    const r = evaluateGate({ review: rec('review-plain.json'), mr: rec('mr-needs-decision.json'), approvalState: rec('approval-state-approved.json'), projectApprovals: rec('project-approvals.json'), pipelineSha: HEAD1 });
    expect(r.pass).toBe(false);
    expect(r.reasons.join()).toContain('needs-decision');
    expect(evaluateGate({ review: rec('review-plain.json'), mr: rec('mr.json'), approvalState: rec('approval-state-unapproved.json'), projectApprovals: rec('project-approvals.json'), pipelineSha: HEAD1 }).pass).toBe(true);
  });

  it('TC-E29-06 policyApprovalRequired without code-owner approval; then approved; then new push: fails, passes, fails again until re-approved', async () => {
    const review = rec('review-policy.json');
    const step1 = evaluateGate({ review, mr: rec('mr.json'), approvalState: rec('approval-state-unapproved.json'), projectApprovals: rec('project-approvals.json'), pipelineSha: HEAD1 });
    expect(step1.pass).toBe(false);
    expect(step1.reasons.join()).toContain('code-owner approval');
    const step2 = evaluateGate({ review, mr: rec('mr.json'), approvalState: rec('approval-state-approved.json'), projectApprovals: rec('project-approvals.json'), pipelineSha: HEAD1 });
    expect(step2.pass).toBe(true);
    // new push: GitLab reset the approvals (reset_approvals_on_push); the new pipeline checks HEAD2
    const step3 = evaluateGate({ review, mr: rec('mr-after-push.json'), approvalState: rec('approval-state-after-push.json'), projectApprovals: rec('project-approvals.json'), pipelineSha: HEAD2 });
    expect(step3.pass).toBe(false);
    // an old pipeline (HEAD1) re-run after the push cannot pass either, even with the old approval recorded
    const stale = evaluateGate({ review, mr: rec('mr-after-push.json'), approvalState: rec('approval-state-approved.json'), projectApprovals: rec('project-approvals.json'), pipelineSha: HEAD1 });
    expect(stale.pass).toBe(false);
    // without reset-on-push an approval cannot be tied to the head: refuse
    expect(evaluateGate({ review, mr: rec('mr.json'), approvalState: rec('approval-state-approved.json'), projectApprovals: rec('project-approvals-no-reset.json'), pipelineSha: HEAD1 }).pass).toBe(false);
    // the CLI entry reads the same three endpoints with a read-only token
    const d = tempDir();
    tmp.push(d);
    writeFileSync(join(d, 'review.json'), JSON.stringify(review));
    const log: { method: string; url: string }[] = [];
    const routes = { 'GET /projects/7/merge_requests/42': rec('mr.json'), 'GET /projects/7/merge_requests/42/approval_state': rec('approval-state-approved.json'), 'GET /projects/7/approvals': rec('project-approvals.json') };
    const env = { CI_API_V4_URL: 'https://gitlab.example/api/v4', CI_PROJECT_ID: '7', CI_MERGE_REQUEST_IID: '42', APICLI_API_TOKEN: 'read-only', CI_MERGE_REQUEST_SOURCE_BRANCH_SHA: HEAD1 };
    const code = await withEnv(env, () => gateMain(['--review', join(d, 'review.json')], stubFetch(routes, log)));
    expect(code).toBe(0);
    expect(log.every((l) => l.method === 'GET')).toBe(true);
  });

  it('TC-E29-07 removing the policy-change label does not change the gate outcome', () => {
    const review = rec('review-policy.json');
    const withLabel = rec('mr.json');
    const without = { ...withLabel, labels: withLabel.labels.filter((l: string) => l !== 'policy-change') };
    for (const st of ['approval-state-unapproved.json', 'approval-state-approved.json']) {
      const a = evaluateGate({ review, mr: withLabel, approvalState: rec(st), projectApprovals: rec('project-approvals.json'), pipelineSha: HEAD1 });
      const b = evaluateGate({ review, mr: without, approvalState: rec(st), projectApprovals: rec('project-approvals.json'), pipelineSha: HEAD1 });
      expect(b).toEqual(a);
    }
    expect(readFileSync(join(REPO_ROOT, 'templates/ci/decision-gate.mjs'), 'utf8')).not.toMatch(/['"]policy-change['"]\s*[)=]/);
  });

  it('TC-E29-08 MR conflicting with target: merge-check posts the conflict report; nothing pushed (job steps simulated locally)', async () => {
    const driver = await (await import('../../build.mjs')).buildMergeDriver();
    const F = sampleTreeFiles();
    const E = 'api/shared/types/Email.yaml';
    const origin = GitSandbox.create(F);
    initRepoFiles(origin.dir, { root: 'api' });
    origin.git(['add', '-A']);
    origin.commit({ message: 'init' });
    origin.branch('feature', 'main', [{ files: { [E]: serializeValue({ type: 'string', format: 'email', maxLength: 200 }, 'Schema') } }]);
    origin.checkout('main');
    origin.commit({ files: { [E]: serializeValue({ type: 'string', format: 'email', maxLength: 320 }, 'Schema') } });
    const refsBefore = origin.git(['show-ref']).stdout;
    // throwaway checkout of the MR branch (the job's GIT_STRATEGY: clone)
    const ck = tempDir();
    tmp.push(ck, dirnameOf(origin.dir));
    const cl = spawnSync('git', ['clone', '-q', '-b', 'feature', origin.dir, join(ck, 'w')], { env: origin.env, encoding: 'utf8' });
    expect(cl.status, cl.stderr).toBe(0);
    const w = join(ck, 'w');
    const g = (args: string[]) => spawnSync('git', args, { cwd: w, env: origin.env, encoding: 'utf8' });
    await withEnv(origin.env, async () => (await import('../../src/vcs/install.ts')).gitInstall(w, { driverPath: driver }));
    expect(g(['merge', '--no-commit', '--no-ff', 'origin/main']).status).toBe(1);
    const r = await withEnv(origin.env, () => runMerge(w));
    expect(r.exitCode).toBe(7);
    const md = mergeReportMarkdown(r);
    expect(md).toContain('MG-001');
    const posted: string[] = [];
    await upsertNote({ apiBase: 'https://gitlab.example/api/v4', project: '7', iid: '42', token: 't', marker: 'apispectree:merge-check', body: md, fetchImpl: stubFetch({ 'GET /projects/7/merge_requests/42/notes': [], 'POST /projects/7/merge_requests/42/notes': (b?: string) => { posted.push(JSON.parse(b!).body); return { id: 1 }; } }) });
    expect(posted[0]).toContain('/apispectree resolve');
    expect(g(['merge', '--abort']).status).toBe(0);
    expect(origin.git(['show-ref']).stdout).toBe(refsBefore); // nothing pushed
    expect(tpl['merge-check'].script.join('\n')).not.toMatch(/git push/);
    expect(tpl['merge-check'].rules[0].if).toContain('"detached"');
  });

  it.skip('TC-E29-09 merge train with an MR whose merged result introduces MG-004: rejected by the train pipeline (pending: needs a live GitLab merge train)', () => {});
  it('TC-E29-09a (static) the train pipeline runs the blocking lint job on the merged result (merge_request_event includes merge_train pipelines)', () => {
    expect(tpl.lint.rules[0].if).toBe('$CI_PIPELINE_SOURCE == "merge_request_event"');
    expect(tpl.lint.allow_failure).toBeUndefined();
    expect(tpl['merge-check'].rules[0].if).not.toContain('merge_train"');
  });

  it.skip('TC-E29-10 sync-verify on an MR changing the sync record reproduces the digest (pending: needs a live GitLab runner and Track D\'s split --sync --verify-record)', () => {});
  it('TC-E29-10a (static) sync-verify runs only when upstream/*.sync.json changes', () => {
    expect(tpl['sync-verify'].rules[0].changes).toEqual(['upstream/*.sync.json']);
    expect(tpl['sync-verify'].script.join('\n')).toContain('split --sync --dry-run --verify-record');
  });
});

function dirnameOf(p: string): string { return join(p, '..'); }
