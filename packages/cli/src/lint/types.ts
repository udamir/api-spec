/**
 * The check pipeline contract (AD §11.2, §16.6): an ordered list of stages, each a typed plug-in that names the rules it
 * reports, the requirements it needs from earlier stages, and returns findings with a coverage state. Later modules
 * (recorded-change verification, history, migration rules, bundle's pre-check, prepare, fix) add stages through this
 * interface without touching the runner.
 */
import type { Assembled } from '../assemble/index.ts';
import type { RefGraph } from '../graph/index.ts';
import type { Manifest, Tree } from '../layout/index.ts';
import type { CoverageState, Finding, Fixability, RuleRegistry } from '../report/index.ts';
import type { FileStore } from '../store/index.ts';
import type { Json, Sha256 } from '../util/index.ts';
import type { CheckCache } from './cache.ts';

/** What a stage needs from the findings of the stages before it; unmet, the stage is `blocked`. */
export interface Requirement {
  /** Stable name, shown in the coverage reason (`parsed-tree`) */
  readonly id: string;
  /** The findings that break the requirement (empty: met) */
  blockers(findings: readonly Finding[]): readonly Finding[];
}

/** What every stage can read. Derived artifacts are computed once, on first use. */
export interface StageContext {
  readonly tree: Tree;
  readonly manifest: Manifest;
  /** The checked store (working tree, index or commit): migrations and the inventory are read from it */
  readonly store: FileStore;
  /** The reference date (ISO instant, AD §4.6) */
  readonly referenceDate: string;
  graph(): RefGraph;
  assembled(): Assembled;
  /** The check cache (`.aspec/cache`; `NO_CACHE` with `--no-cache`) */
  readonly cache: CheckCache;
  /** Findings of the stages that ran before this one */
  readonly earlier: readonly Finding[];
}

/**
 * A stage's own verdict on its coverage; `blocked` is decided by the runner, and so is `failed` for a stage that
 * throws. A stage reports `failed` itself when a prerequisite it names in its findings stops it (a mandatory one: the
 * analysis is incomplete, exit 6, never a pass); `unsupported` only where there is nothing to analyse.
 */
export type StageState = Extract<CoverageState, 'completed' | 'unsupported' | 'failed'>;

export interface StageOutcome {
  readonly findings: readonly Finding[];
  /** Default `completed` */
  readonly state?: StageState;
  /** CLI-authored reason for an `unsupported` or `failed` state */
  readonly reason?: string;
}

export interface Stage {
  /** Stable stage id (`references`); the coverage entry's name */
  readonly id: string;
  /** Rule ids the stage may report (rule selection and coverage per rule) */
  readonly rules: readonly string[];
  readonly needs: readonly Requirement[];
  /** A failure (throw) of a mandatory stage makes the analysis incomplete (exit 6) */
  readonly mandatory: boolean;
  run(ctx: StageContext): StageOutcome | Promise<StageOutcome>;
}

export interface CheckInput {
  readonly tree: Tree;
  readonly manifest: Manifest;
  readonly store: FileStore;
  readonly referenceDate: string;
  readonly stages: readonly Stage[];
  /** Every rule a finding may name (manifest policy and selection) */
  readonly rules: RuleRegistry;
  /** Rule ids selected with `--rules`; all when absent */
  readonly selected?: ReadonlySet<string>;
  /** Changed-file scope (`--changed-since`, `--staged`): repository paths */
  readonly changed?: ReadonlySet<string>;
  /** The check cache (default: none) */
  readonly cache?: CheckCache;
}

export interface StageReport {
  readonly id: string;
  readonly rules: readonly string[];
  readonly state: CoverageState;
  readonly mandatory: boolean;
  readonly reason?: string;
  readonly findings: number;
}

export interface CheckResult {
  /** Findings after manifest policy, selection and scope, unsorted */
  readonly findings: readonly Finding[];
  readonly stages: readonly StageReport[];
  /** Manifest problems of the lint section (IN-006) */
  readonly policyFindings: readonly Finding[];
  /** Findings dropped by an exception or an `off` severity */
  readonly suppressed: number;
  /** Findings outside the changed-file scope */
  readonly outOfScope: number;
}

/** One tree edit of a fix (AD §11.4 step 2): a file, a JSON Pointer in it, the operation and the value. */
export interface TreeEdit {
  readonly file: string;
  readonly pointer: string;
  readonly op: 'add' | 'replace' | 'remove' | 'rename';
  readonly value?: Json;
  /** New repository path of a file rename */
  readonly to?: string;
}

export interface FixChoice {
  readonly label: string;
  readonly edits: readonly TreeEdit[];
  /** The edits as a migration change group */
  readonly changes?: Json;
}

/** `edit`: tree edits to capture into the migration; `reapply`: apply derives the fix; `manual`: choices only. */
export type FixKind = 'edit' | 'reapply' | 'manual';

export interface PlannedFix {
  /** Fingerprint of the finding it resolves */
  readonly finding: string;
  readonly rule: string;
  readonly fixability: Fixability;
  readonly kind: FixKind;
  readonly file?: string;
  /** SHA-256 of the file the edits were computed against */
  readonly sha256?: Sha256;
  readonly edits: readonly TreeEdit[];
  /** The edits as a migration change group (`{ file, add|update|remove|rename: [...] }`) */
  readonly changes?: Json;
  readonly choices?: readonly FixChoice[];
  readonly command?: string;
}

export interface FixPlan {
  readonly fixes: readonly PlannedFix[];
  /** Fingerprints of fixable findings that were not planned (a conditional fix not selected with `--only`) */
  readonly skipped: readonly string[];
}
