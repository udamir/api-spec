import type { Range } from '../yaml/parse.ts';
import { sha256 } from '../util/canon.ts';

/** Agent report contract (HLD §5.6, Appendix C). */
export type Level = 'E' | 'N' | 'W' | 'I';
export type Fixability = 'safe' | 'conditional' | 'manual';

export interface Location {
  file?: string;
  /** x-untrusted (keys inside the file are API content) */
  pointer?: string;
  range?: Range;
  state?: 'unknown';
}

/** x-untrusted: every field of the API context is API content. */
export interface Context {
  operationId?: string;
  route?: string;
  direction?: 'request' | 'response' | 'parameter' | 'header' | 'callback' | 'none';
  status?: string;
  mediaType?: string;
  schemaPath?: string;
}

export interface JsonPatchOp {
  op: 'add' | 'remove' | 'replace' | 'move' | 'copy' | 'test';
  /** x-untrusted */
  path: string;
  /** x-untrusted */
  from?: string;
  /** x-untrusted */
  value?: unknown;
}

export interface Remediation {
  fixability: Fixability;
  action: string;
  patch?: JsonPatchOp[];
  /** repository-relative file the patch applies to, when it is not the finding's primary file (Track C addition) */
  file?: string;
  fileSha256?: string;
  command?: string;
  choices?: { label: string; patch?: JsonPatchOp[]; command?: string }[];
  preconditions?: string[];
}

export interface Finding {
  id: string;
  rule: string;
  ruleVersion: number;
  nativeCode?: string;
  level: Level;
  category: string;
  location: Location;
  related?: (Location & { role: string })[];
  context?: Context;
  /** x-untrusted */
  actual?: unknown;
  /** x-untrusted */
  expected?: unknown;
  message: { template: string; text: string };
  remediation: Remediation;
  blocks?: string[];
  blockedBy?: string[];
  docs: string;
  /** identity path used for the fingerprint; x-untrusted */
  identityPath?: string;
}

export interface FindingInput {
  rule: string;
  level: Level;
  file?: string;
  pointer?: string;
  range?: Range;
  identityPath?: string;
  context?: Context;
  actual?: unknown;
  expected?: unknown;
  template: string;
  text: string;
  fixability?: Fixability;
  action?: string;
  related?: (Location & { role: string })[];
  patch?: JsonPatchOp[];
  fileSha256?: string;
  command?: string;
  choices?: Remediation['choices'];
  ruleVersion?: number;
}

/** Finding fingerprint (HLD Appendix C, DD §6.11.4). */
export function fingerprint(rule: string, file: string, identityPath: string, contextId: string): string {
  return sha256(`${rule}\0${file}\0${identityPath}\0${contextId}`).slice(0, 16);
}

export function contextId(c?: Context): string {
  return c?.operationId ? `${c.operationId}:${c.direction ?? ''}` : '';
}

export function makeFinding(i: FindingInput): Finding {
  const idPath = i.identityPath ?? i.pointer ?? '';
  const f: Finding = {
    id: fingerprint(i.rule, i.file ?? '', idPath, contextId(i.context)),
    rule: i.rule,
    ruleVersion: i.ruleVersion ?? 1,
    level: i.level,
    category: i.rule.split('-')[0]!,
    location: i.file ? { file: i.file, pointer: i.pointer ?? '', ...(i.range ? { range: i.range } : {}) } : { state: 'unknown' },
    message: { template: i.template, text: i.text },
    remediation: { fixability: i.fixability ?? 'manual', action: i.action ?? 'See rule documentation.' },
    docs: `apicli rules ${i.rule}`,
    identityPath: idPath,
  };
  if (i.related) f.related = i.related;
  if (i.context) f.context = i.context;
  if (i.actual !== undefined) f.actual = i.actual;
  if (i.expected !== undefined) f.expected = i.expected;
  if (i.patch) { f.remediation.patch = i.patch; if (i.fileSha256) f.remediation.fileSha256 = i.fileSha256; }
  if (i.command) f.remediation.command = i.command;
  if (i.choices) f.remediation.choices = i.choices;
  return f;
}

export type ExitCondition = 'cancelled' | 'internal' | 'recovered-transaction' | 'config' | 'missing' | 'incomplete' | 'merge-conflicts' | 'findings' | 'normalization' | 'success';
const EXIT: Record<ExitCondition, number> = { cancelled: 130, internal: 4, 'recovered-transaction': 4, config: 2, missing: 3, incomplete: 6, 'merge-conflicts': 7, findings: 1, normalization: 5, success: 0 };
const PRECEDENCE: ExitCondition[] = ['cancelled', 'internal', 'recovered-transaction', 'config', 'missing', 'incomplete', 'merge-conflicts', 'findings', 'normalization', 'success'];

/** Exit-code selection (HLD §7.3). */
export function selectExit(conds: Iterable<ExitCondition>): { code: number; reason: ExitCondition } {
  const set = new Set(conds);
  for (const c of PRECEDENCE) if (set.has(c)) return { code: EXIT[c], reason: c };
  return { code: 0, reason: 'success' };
}

/** Exit condition from findings: E/N blocking (N alone -> normalization), W blocking in strict mode. */
export function findingsCondition(findings: Finding[], strict = false): ExitCondition {
  const blocking = findings.filter((f) => f.level === 'E' || (strict && f.level === 'W'));
  if (blocking.length) return 'findings';
  if (findings.some((f) => f.level === 'N')) return 'normalization';
  return 'success';
}

export function sortFindings(fs: Finding[]): Finding[] {
  const k = (f: Finding) => [f.location.file ?? '', f.location.pointer ?? '', f.rule, contextId(f.context)];
  return [...fs].sort((a, b) => {
    const ka = k(a); const kb = k(b);
    for (let i = 0; i < ka.length; i++) if (ka[i] !== kb[i]) return ka[i]! < kb[i]! ? -1 : 1;
    return 0;
  });
}
