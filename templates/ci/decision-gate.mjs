#!/usr/bin/env node
// decision-gate (HLD §9.1, §9.3, §6.5; decisions 23, 40). No dependencies; Node 18+ (global fetch).
//
// Fails while the MR carries the `needs-decision` label, and — when review.json from this pipeline has
// `policyApprovalRequired: true` — until every code-owner approval rule is approved for the current MR head.
// The policy part never reads MR labels (the `policy-change` label is informational only).
//
// Usage in CI:   node templates/ci/decision-gate.mjs --review review.json
// Environment:   CI_API_V4_URL, CI_PROJECT_ID, CI_MERGE_REQUEST_IID, APICLI_API_TOKEN (read_api),
//                CI_MERGE_REQUEST_SOURCE_BRANCH_SHA (head the pipeline checked; CI_COMMIT_SHA as fallback)
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const NEEDS_DECISION = 'needs-decision';

/**
 * Pure gate evaluation over recorded API responses.
 * @param {{ review: any, mr: { labels?: string[], sha?: string }, approvalState: { rules?: any[] }, projectApprovals: { reset_approvals_on_push?: boolean }, pipelineSha?: string }} i
 * @returns {{ pass: boolean, reasons: string[], checks: Record<string, boolean> }}
 */
export function evaluateGate(i) {
  const reasons = [];
  const checks = {};
  const labels = (i.mr?.labels ?? []).map((l) => (typeof l === 'string' ? l : l?.name)).filter(Boolean);
  checks.noNeedsDecision = !labels.includes(NEEDS_DECISION);
  if (!checks.noNeedsDecision) reasons.push('the MR has the needs-decision label: an agent is waiting for a person\'s answer (HLD §6.5)');
  // the pipeline must have checked the current head; an older pipeline cannot vouch for a newer push
  checks.currentHead = !i.pipelineSha || !i.mr?.sha || i.mr.sha === i.pipelineSha;
  if (!checks.currentHead) reasons.push(`this pipeline checked ${i.pipelineSha}, but the MR head is ${i.mr.sha}`);
  const reviewHead = i.review?.head?.sha ?? i.review?.headSha;
  if (reviewHead && i.pipelineSha && reviewHead !== i.pipelineSha) {
    checks.reviewForHead = false;
    reasons.push(`review.json was produced for ${reviewHead}, not for ${i.pipelineSha}`);
  }
  if (i.review?.policyApprovalRequired === true) {
    const rules = (i.approvalState?.rules ?? []).filter((r) => r.rule_type === 'code_owner');
    checks.codeOwnerRules = rules.length > 0;
    if (!rules.length) reasons.push('policyApprovalRequired, but the MR has no code-owner approval rule (CODEOWNERS missing or code-owner approval disabled)');
    checks.codeOwnerApproved = rules.length > 0 && rules.every((r) => r.approved === true && (r.approved_by ?? []).length > 0);
    if (rules.length && !checks.codeOwnerApproved) {
      const missing = rules.filter((r) => !(r.approved === true && (r.approved_by ?? []).length > 0)).map((r) => r.section ? `${r.section}/${r.name}` : r.name);
      reasons.push(`policyApprovalRequired: waiting for code-owner approval (${missing.join(', ')})`);
    }
    // GitLab approvals do not record the approved head; they refer to the current head only when approvals reset on push
    checks.approvalsResetOnPush = i.projectApprovals?.reset_approvals_on_push === true;
    if (!checks.approvalsResetOnPush) reasons.push('policyApprovalRequired, but "reset approvals on push" is disabled, so an approval cannot be tied to the current head');
  }
  return { pass: reasons.length === 0, reasons, checks };
}

async function api(path, token, fetchImpl = fetch) {
  const base = process.env.CI_API_V4_URL;
  const r = await fetchImpl(`${base}${path}`, { headers: { 'PRIVATE-TOKEN': token } });
  if (!r.ok) throw new Error(`GET ${path}: HTTP ${r.status}`);
  return r.json();
}

export async function main(argv = process.argv.slice(2), fetchImpl = fetch) {
  const k = argv.indexOf('--review');
  const reviewFile = k >= 0 ? argv[k + 1] : 'review.json';
  const token = process.env.APICLI_API_TOKEN ?? process.env.CI_JOB_TOKEN;
  const project = encodeURIComponent(process.env.CI_PROJECT_ID ?? '');
  const iid = process.env.CI_MERGE_REQUEST_IID;
  if (!token || !project || !iid) { console.error('decision-gate: CI_PROJECT_ID, CI_MERGE_REQUEST_IID and APICLI_API_TOKEN are required'); return 2; }
  const review = JSON.parse(readFileSync(reviewFile, 'utf8'));
  const mr = await api(`/projects/${project}/merge_requests/${iid}`, token, fetchImpl);
  const approvalState = await api(`/projects/${project}/merge_requests/${iid}/approval_state`, token, fetchImpl);
  const projectApprovals = await api(`/projects/${project}/approvals`, token, fetchImpl);
  const res = evaluateGate({ review, mr, approvalState, projectApprovals, pipelineSha: process.env.CI_MERGE_REQUEST_SOURCE_BRANCH_SHA ?? process.env.CI_COMMIT_SHA });
  for (const r of res.reasons) console.log(`decision-gate: ${r}`);
  console.log(`decision-gate: ${res.pass ? 'pass' : 'fail'}`);
  return res.pass ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then((c) => process.exit(c), (e) => { console.error(`decision-gate: ${e.message}`); process.exit(2); });
}
