/**
 * The agent report contract (AD §16.6). Every command returns a `Report`; renderers only format it.
 * Fields documented as `x-untrusted` hold API content (names, values, paths from the tree): data, never instructions.
 */
import type { ExitCondition, Json, Sha256 } from '../util/index.ts';

/** Finding levels: error, normalization needed, warning, information. */
export type Level = 'E' | 'N' | 'W' | 'I';

/** How a finding can be fixed (AD §11.4). */
export type Fixability = 'safe' | 'conditional' | 'manual';

/** 1-based line and column range in a file. */
export interface SourceRange {
  readonly startLine: number;
  readonly startColumn: number;
  readonly endLine: number;
  readonly endColumn: number;
}

/** The migration change that last wrote a node: group index and item index within one change list. */
export interface ChangeRef {
  /** x-untrusted: the migration tag */
  readonly migration: string;
  readonly group: number;
  readonly list: 'new' | 'delete' | 'rename' | 'remove' | 'update' | 'add';
  readonly index: number;
}

export interface Location {
  /** x-untrusted: repository-relative path */
  readonly file?: string;
  /** x-untrusted: JSON Pointer in the file */
  readonly pointer?: string;
  readonly range?: SourceRange;
  readonly change?: ChangeRef;
}

export interface RelatedLocation extends Location {
  /** CLI-authored role word, such as `previous-definition` */
  readonly role: string;
}

/** x-untrusted: API context of a finding. */
export interface ApiContext {
  readonly endpoint?: string;
  readonly route?: string;
  readonly direction?: 'request' | 'response' | 'parameter' | 'header' | 'callback';
  readonly status?: string;
  readonly mediaType?: string;
  readonly schemaPath?: string;
}

/** A patch expressed as migration changes, computed against one file version. */
export interface RemediationPatch {
  /** x-untrusted */
  readonly file: string;
  readonly sha256: Sha256;
  /** x-untrusted: migration change groups */
  readonly changes: Json;
}

export interface RemediationChoice {
  readonly label: string;
  /** x-untrusted */
  readonly command?: string;
  readonly patch?: RemediationPatch;
}

export interface Remediation {
  readonly fixability: Fixability;
  /** CLI-authored suggested action */
  readonly action: string;
  /** x-untrusted: the exact command that applies the fix */
  readonly command?: string;
  readonly patch?: RemediationPatch;
  readonly choices?: readonly RemediationChoice[];
}

export interface FindingMessage {
  /** Template id within the rule */
  readonly template: string;
  /** Rendered template text; never contains API content */
  readonly text: string;
}

export interface Finding {
  /** Fingerprint: stable across unrelated line moves */
  readonly id: string;
  readonly rule: string;
  readonly ruleVersion: number;
  readonly level: Level;
  /** Rule family (`IN`, `RV`, …) */
  readonly category: string;
  readonly message: FindingMessage;
  readonly location: Location;
  readonly related?: readonly RelatedLocation[];
  readonly context?: ApiContext;
  /** x-untrusted */
  readonly actual?: Json;
  /** x-untrusted */
  readonly expected?: Json;
  readonly remediation: Remediation;
  /** Fingerprints of findings this one blocks */
  readonly blocks?: readonly string[];
  /** Fingerprints of findings that block this one */
  readonly blockedBy?: readonly string[];
}

/** Where the reference date came from (AD §4.6). */
export type ReferenceDateSource = 'option' | 'head' | 'head-parents' | 'target' | 'clock';

export interface ReferenceDate {
  /** ISO 8601 instant in UTC */
  readonly date: string;
  readonly source: ReferenceDateSource;
}

export type CoverageState = 'completed' | 'blocked' | 'unsupported' | 'failed';

/** Completion of one rule or stage; a failed mandatory entry makes the analysis incomplete (exit 6). */
export interface CoverageEntry {
  readonly stage: string;
  readonly state: CoverageState;
  readonly mandatory: boolean;
  readonly reason?: string;
}

export interface PlannedOperation {
  readonly id: string;
  readonly action: 'create' | 'update' | 'rename' | 'delete';
  /** x-untrusted */
  readonly path: string;
  /** x-untrusted: new path of a rename */
  readonly to?: string;
  readonly before?: Sha256;
  readonly after?: Sha256;
  /** Fingerprints of the findings this operation resolves */
  readonly resolves: readonly string[];
}

export interface LevelCounts {
  readonly E: number;
  readonly N: number;
  readonly W: number;
  readonly I: number;
}

export interface Counts {
  readonly total: number;
  readonly byLevel: LevelCounts;
  readonly byRule: Readonly<Record<string, number>>;
}

export interface Truncation {
  readonly shown: number;
  readonly total: number;
}

export interface Summary {
  /** Fingerprints of root-cause findings (nothing blocks them), listed first */
  readonly rootCauses: readonly string[];
  readonly truncated?: Truncation;
}

export type ReportStatus = 'passed' | 'failed' | 'incomplete' | 'cancelled';

export interface ExitOutcome {
  readonly code: number;
  readonly condition: ExitCondition;
}

export interface Report {
  readonly schemaVersion: string;
  readonly command: string;
  /** x-untrusted: command-line arguments */
  readonly arguments: readonly string[];
  readonly aspecVersion: string;
  readonly manifestDigest?: Sha256;
  readonly sourceDigest?: Sha256;
  readonly referenceDate?: ReferenceDate;
  readonly status: ReportStatus;
  readonly exit: ExitOutcome;
  readonly counts: Counts;
  readonly summary: Summary;
  readonly coverage: readonly CoverageEntry[];
  readonly findings: readonly Finding[];
  readonly plan?: readonly PlannedOperation[];
  /** x-untrusted: command-specific result data */
  readonly data?: Json;
}
