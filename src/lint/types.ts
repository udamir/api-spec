/**
 * Cross-track contract for `lint` (DD §6.10). Owned by Track C.
 * Other tracks import ONLY these types and:
 *
 *   src/lint/check.ts
 *     runCheck(tree: Tree, opts?: CheckOptions): Promise<CheckResult>
 *
 * Until Track C delivers, other tracks may fall back to `tree.findings` plus graph errors.
 */
import type { Finding } from '../report/types.ts';

export interface CheckOptions {
  strict?: boolean;
  /** restrict reporting to these files (full graph is always built) */
  changedFiles?: string[];
  asOf?: string;
  rules?: string[];
  engine?: 'spectral' | 'redocly' | 'none';
  noCache?: boolean;
  cacheDir?: string;
  /** Track C additions (all optional). */
  /** rule ownership suppression (HLD §5.3); on for tree runs, off when linting a split input. Default true. */
  ownership?: boolean;
  /** extra rules registered for this run (tests, experiments) */
  extraRules?: unknown[];
  /** IS-012 reference-member selection with a base revision: repo path → last commit time (seconds) of members changed since the base */
  changedSince?: Record<string, number>;
  /** test hook: called at named step boundaries (cache writes) */
  onBoundary?: (name: string) => void;
}

export interface Coverage {
  rule: string;
  state: 'completed' | 'blocked' | 'unsupported' | 'failed';
  reason?: string;
  /** fingerprints of the findings that blocked this rule (fully or for some files) */
  blockedBy?: string[];
  /** files skipped because a dependency reported a blocking finding there */
  blockedFiles?: string[];
}

export interface CheckResult {
  findings: Finding[];
  coverage: Coverage[];
  /** true when no E/N (and in strict mode no W) findings */
  passed: boolean;
  /** Track C additions */
  /** a mandatory rule failed or an engine defect happened (exit 6 / 4) */
  incomplete?: boolean;
  internalDefects?: string[];
  /** total findings before the changed-file filter */
  unfilteredCount?: number;
}
