/**
 * Shared types of the split planner (DD §6.13). Track A3.
 */
import type { Finding } from '../report/types.ts';
import type { PlannedChange } from '../compare/types.ts';
import type { Manifest } from '../layout/manifest.ts';
import type { FileStore, RepoPath } from '../store/store.ts';

export type Json = unknown;
export type Obj = Record<string, unknown>;

export interface SplitInput { store: FileStore; entry: RepoPath }

export interface SplitOptions {
  /** Tree root inside the output (default `api`); the manifest is written at the repository root. */
  root?: string;
  manifest?: Partial<Manifest>;
  /** Accept OpenAPI 3.0.x input and convert it to 3.1 (HLD §3.2 step 3). */
  upgrade?: boolean;
  /** Overrides `split.extractInline` (default `objects`). */
  extractInline?: 'off' | 'objects' | 'all';
  keepShared?: string[];
  dropUnused?: boolean;
  /** Reference date `YYYY-MM-DD` for sharing-exception expiry. */
  asOf?: string;
  /** Pinned placements from sync (Track D); accepted and currently ignored by the planner. */
  pinned?: unknown;
  /** Allow remote references (fetched once into the snapshot). */
  allowRemote?: boolean;
  /** Fetch function for remote references (defaults to global fetch). */
  fetch?: (url: string) => Promise<string>;
  /** Directory that bounds relative references of the input (default: the entry's directory). */
  boundary?: string;
  /** Test hook: replace api-ref-bundler's `bundle` (used to inject a loss, TC-E08-07). */
  bundler?: BundleFn;
  /** `$defs` pre-promotion for multi-file input (default true; false documents the bundler defect, TC-E08-02). */
  prePromoteDefs?: boolean;
}

export type BundleFn = (base: string, resolver: (p: string) => Promise<object>, options?: object) => Promise<unknown>;

export type PlacementKind = 'enum' | 'type' | 'error' | 'exception' | 'export' | 'copies';

export interface PlacementRecord {
  component: string;
  kind: PlacementKind;
  /** operations that reach the component (code-point order) */
  operations: string[];
  /** why a component that looks shareable was not shared */
  reason?: string;
  /** keywords that prevented an enum or simple-type shape (IS-003 / IS-010) */
  blocking?: string[];
  /** operations whose direct body-root use (type) or non-error use (error model) gets a local copy */
  localCopies?: string[];
}

export interface Demotion {
  component: string;
  from: 'error';
  to: 'copies';
  reason: 'used-outside-errors' | 'references-local' | 'references-exception';
  cause: { operationId?: string; useClass?: string; via?: string; member?: string };
  iteration: number;
}

export interface CopyGroupOut { origin: RepoPath; members: RepoPath[]; component: string }

export interface SplitResult {
  /** canonical tree files incl. `apispectree.yaml` (repository-relative paths) */
  files: Map<RepoPath, string>;
  planned: PlannedChange[];
  findings: Finding[];
  copyGroups: CopyGroupOut[];
  demotions: Demotion[];
  /** bundled and upgraded input as one document, for the round-trip gate */
  inputDoc: Obj;
  stopped?: { rule: string; reason: string };
  /** additional report data */
  placements: PlacementRecord[];
  exceptionsAdded: { name: string; reason: string; via: string }[];
  discriminatorMappings: { owner: string; added: Record<string, string> }[];
  stats: SplitStats;
  /** planned values by path (same content as `files`, before serialization) */
  values?: Map<string, unknown>;
  /** maps a pointer of `inputDoc` to the source file and pointer (upgrade map + bundle provenance) */
  locate: (pointer: string) => { file: string; pointer: string; line?: number } | undefined;
}

export interface SplitStats {
  operations: number;
  components: number;
  fixpointIterations: number;
  files: number;
  bytes: number;
  copiesPerComponent: Record<string, number>;
  largestCopyGroup: number;
  ms: { input: number; upgrade: number; plan: number; emit: number; total: number };
}
