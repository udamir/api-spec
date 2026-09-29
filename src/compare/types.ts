/**
 * Cross-track contract for the `compare` module (DD §5.6, §6.8). Owned by Track A2.
 * Other tracks import ONLY these types and the functions listed below:
 *
 *   src/compare/model.ts
 *     buildModel(doc: Record<string, unknown>, opts?: { origins?: OriginIndex }): EffectiveModel
 *   src/compare/gates.ts
 *     runGate(input: GateInput): GateResult
 *   src/compare/classify.ts
 *     classifyChanges(before: EffectiveModel, after: EffectiveModel): Change[]
 *     diffModels(before: EffectiveModel, after: EffectiveModel): ModelEdit[]   // unclassified identity-path edits (sync gate)
 */
import type { OriginIndex } from '../assemble/assemble.ts';

export type Sha256 = string;

/** Canonical node of the hash-consed model; children referenced by hash. */
export type CanonNode = unknown;

export interface Hashed { hash: Sha256; node: CanonNode }

export interface DiscriminatorFact { owner: string; propertyName: string; values: Record<string, Sha256> }
export interface SecurityFact { scope: string; requirements: string[] }

export interface EffectiveModel {
  /** route key (METHOD /path/{} or `webhook METHOD name`) → hashed operation */
  operations: Map<string, Hashed>;
  /** component schema names and security scheme names */
  names: { schemas: string[]; securitySchemes: string[] };
  discriminators: DiscriminatorFact[];
  security: SecurityFact[];
  root: Hashed;
  /** pointer resolution for first-difference reporting */
  pointerOfHash?: Map<Sha256, string>;
}

export interface Loc { file: string; pointer: string }

export type PlannedChange =
  | { type: 'relocation'; from: Loc; to: Loc }
  | { type: 'copy'; component: string; copies: { operationId: string; name: string; file: string }[] }
  | { type: 'rename'; kind: 'schema' | 'scheme' | 'operation'; from: string; to: string }
  | { type: 'promotion'; source: Loc; name: string; file: string }
  | { type: 'extraction'; source: Loc; name: string; file: string }
  | { type: 'generated-operation-id'; route: string; operationId: string }
  | { type: 'upgrade'; conversion: string; before: Loc; after: Loc }
  | { type: 'removal'; component: string; componentKind: string }
  | { type: 'placement-migration'; renames: { from: string; to: string }[]; added: string[]; removed: string[] }
  | { type: 'ordering'; file: string; pointer: string }
  | { type: 'new-operation'; route: string; operationId: string; names: string[] }
  /** Additive (A2): Link `operationRef` rewritten to `operationId` (HLD §3.2 step 5). The model already normalizes it. */
  | { type: 'link-operation-ref'; source: Loc; operationRef: string; operationId: string };

export type GateMode = 'preserve' | 'planned' | 'additive' | 'resolution' | 'sync';

export interface GateInput {
  mode: GateMode;
  before: Record<string, unknown>;       // standard OpenAPI document (assembled tree or split input)
  after: Record<string, unknown>;
  planned?: PlannedChange[];
  beforeOrigins?: OriginIndex;
  afterOrigins?: OriginIndex;
  /** Additive (A2): line resolvers for origin files, e.g. `compareInputFromTree(tree).lineOf`. */
  beforeLineOf?: (file: string, pointer: string) => number | undefined;
  afterLineOf?: (file: string, pointer: string) => number | undefined;
}

/** Additive (A2): `filePointer` is the pointer inside `file` (origin-mapped). */
export interface DiffLoc { pointer: string; file?: string; filePointer?: string; line?: number }

export interface GateDifference {
  /** `ref-sibling-conflict` (additive, A2): a `$ref` sibling overlaps the target without a single-keyword intersection. */
  kind: 'operation' | 'root' | 'names' | 'discriminator' | 'security' | 'example' | 'unplanned-change-type' | 'ref-sibling-conflict';
  key?: string;
  before?: DiffLoc;
  after?: DiffLoc;
  detail?: unknown;
}

export interface GateResult {
  ok: boolean; mode: GateMode; differences: GateDifference[]; ms?: number;
  /** Additive (A2): the planned changes that were applied (report lists them with NM-008). */
  applied?: PlannedChange[];
  /** Additive (A2): stage timings in ms (beforeModel, afterModel, compare). */
  stages?: Record<string, number>;
}

export type ChangeClass = 'breaking' | 'non-breaking' | 'annotation' | 'unclassified';

export interface Change {
  identityPath: string;
  operation?: string;           // route key
  direction?: 'request' | 'response' | 'parameter' | 'none';
  action: 'add' | 'remove' | 'replace' | 'reorder';
  before?: unknown;
  after?: unknown;
  class: ChangeClass;
  rule?: string;
}

export interface ModelEdit { identityPath: string; action: 'add' | 'remove' | 'replace'; before?: unknown; after?: unknown }
