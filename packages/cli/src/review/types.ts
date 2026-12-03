/**
 * The JSON content of `aspec diff` and `aspec changelog` (AD §13.1, §13.2): `report.data` of their reports. Every
 * member that holds API or repository content (paths, pointers, names, values, titles) is untrusted data; the
 * Markdown renderers put it in code spans only. Plain type aliases (not interfaces) so the values are `Json`.
 */
import type { ChangeClass } from '../compare/index.ts';
import type { ResolutionTake } from '../migrate/index.ts';
import type { Json } from '../util/index.ts';

export const DIFF_SCHEMA = 'aspec-diff/1';
export const CHANGELOG_SCHEMA = 'aspec-changelog/1';

/** The sections of AD §13.1 a ledger entry can be assigned to. */
export type SectionId =
  | 'verdict'
  | 'migrations'
  | 'policy'
  | 'models'
  | 'groups'
  | 'endpoints'
  | 'renames'
  | 'decisions'
  | 'unclassified';

/** `tree`: bundled; `no-tree`: no `aspec.yaml` (before `init`); `unbundled`: the tree does not bundle. */
export type SideState = 'tree' | 'no-tree' | 'unbundled';

export type SideInfo = {
  /** The revision as given, `working tree`, or `expected tree` */
  readonly rev: string;
  readonly commit?: string;
  readonly state: SideState;
};

export type FileStatus = 'added' | 'removed' | 'modified';

/** AD §13.1 names the annotation class "documentation". */
export type HighestClass = 'breaking' | 'risky' | 'deprecated' | 'non-breaking' | 'documentation' | 'none';

export type Verdict = {
  readonly text: string;
  readonly initialImport: boolean;
  readonly partial: boolean;
  readonly endpoints: {
    readonly added: number;
    readonly removed: number;
    readonly changed: number;
    readonly deprecated: number;
  };
  readonly highestClass: HighestClass;
  /** No classified API change: only formatting and tree-only changes */
  readonly noApiChange: boolean;
  readonly noApiChangeFiles: { readonly formatting: number; readonly treeOnly: number };
  /** Approval by a code owner: policy changes or major model versions (AD §13.5) */
  readonly approvalRequired: boolean;
  readonly policyApprovalRequired: boolean;
  /** A model file moved to a new major version */
  readonly codeOwnerRequired: boolean;
};

export type MigrationItem = {
  readonly tag: string;
  readonly title?: string;
  readonly file: string;
  /** `merged`: listed in the head inventory and not in the base's; `changed`: a migration file that changed */
  readonly status: 'merged' | 'changed';
};

export type RecordedCheck = {
  /** Whether the RV-016 verification ran (it needs the apply engine) */
  readonly computed: boolean;
  /** Number of RV-016 findings (they are the report's findings) */
  readonly findings: number;
};

export type MigrationsSection = {
  readonly recorded: RecordedCheck;
  readonly items: readonly MigrationItem[];
  readonly inventoryChanged: boolean;
};

export type PolicyArea = 'lint' | 'sharing' | 'change' | 'bundle.stripExtensions' | 'other' | 'marker';

export type PolicyItem = {
  readonly id: string;
  readonly type: 'manifest' | 'marker-removed' | 'marker-added' | 'marker-changed';
  readonly file: string;
  /** Manifest pointer, or the pointer of the marked node */
  readonly pointer: string;
  readonly area: PolicyArea;
  readonly before?: Json;
  readonly after?: Json;
  readonly approvalRequired: boolean;
};

/** How a model field changed, from its classes at the request and the response position. */
export type FieldKind =
  | 'added'
  | 'removed'
  | 'renamed'
  | 'tightened'
  | 'loosened'
  | 'documentation'
  | 'reference'
  | 'changed';

export type FieldChange = {
  readonly pointer: string;
  readonly kind: FieldKind;
  readonly keyword: string;
  /** The class in a request; absent when requests never carry the field (`readOnly`) */
  readonly request?: ChangeClass;
  /** The class in a response; absent when responses never carry the field (`writeOnly`) */
  readonly response?: ChangeClass;
  readonly before?: Json;
  readonly after?: Json;
  /** A renamed key's new name (`renamed`: a key rename the range's history entries recorded) */
  readonly to?: string;
};

/** One history entry a migration added: its tag and the change items as `<list> <path>`. */
export type RecordedEntry = {
  readonly version: string;
  readonly tag: string;
  readonly changes: readonly string[];
  /** Only `$ref` updates of a file the migration does not name: written by the cascade (a file moved, a version moved) */
  readonly cascade?: true;
};

export type ModelMove = 'none' | 'revision' | 'major' | 'new' | 'deleted';

export type ModelItem = {
  readonly id: string;
  readonly file: string;
  readonly name?: string;
  readonly status: FileStatus | 'renamed';
  /** The base path of a renamed file */
  readonly from?: string;
  readonly before?: string;
  readonly after?: string;
  readonly move: ModelMove;
  /** A major version needs a code owner (AD §13.5) */
  readonly codeOwner: boolean;
  readonly fields: readonly FieldChange[];
  readonly recorded: readonly RecordedEntry[];
  /** operationIds of the endpoints that reach the file */
  readonly endpoints: readonly string[];
  /** Endpoint files whose only change for this model is the reference version (collapsed cascade lines) */
  readonly cascade: readonly string[];
};

export type Member = {
  readonly file: string;
  readonly pointer: string;
  readonly operationId?: string;
};

/** A change of a node as an edit at a pointer relative to the node. */
export type NodeEdit = {
  readonly pointer: string;
  readonly action: 'add' | 'remove' | 'replace';
  readonly before?: Json;
  readonly after?: Json;
};

export type GroupChange = { readonly members: readonly Member[]; readonly edits: readonly NodeEdit[] };

export type GroupItem = {
  readonly id: string;
  readonly kind: 'copy' | 'response';
  readonly name: string;
  /** The change most members made, shown once */
  readonly change?: GroupChange;
  /** Members that changed differently */
  readonly diverging: readonly GroupChange[];
  readonly notUpdated: readonly Member[];
  readonly added: readonly Member[];
  readonly removed: readonly Member[];
};

/** One part of a place in the API: a CLI word, an API value, or both (`response` `200`). */
export type Part = { readonly word?: string; readonly value?: string };

export type ApiChange = {
  /** The change in API context: `response 200 → items[] → status: enum value archived added (breaking)` */
  readonly text: string;
  /** Where: the parts of the pointer (`response 200`, `items[]`, `status`) */
  readonly place: readonly Part[];
  /** What, when it is a set member (`enum value archived`, `required id`) */
  readonly subject?: Part;
  /** `added`, `removed`, `changed`, `reordered` */
  readonly verb: string;
  readonly class: ChangeClass;
  readonly action: string;
  readonly keyword: string;
  readonly rule: string;
  readonly pointer: string;
  readonly before?: Json;
  readonly after?: Json;
};

export type EndpointStatus = 'added' | 'removed' | 'changed' | 'deprecated' | 'tree-only' | 'files-only';

export type EndpointItem = {
  readonly id: string;
  readonly route: string;
  readonly routeKey: string;
  readonly operationId?: string;
  readonly status: EndpointStatus;
  readonly class: ChangeClass | 'none';
  readonly changes: readonly ApiChange[];
  /** New `x-aspec-versions` lines (revisions; a new endpoint starts at `v1.0`) */
  readonly versions: readonly { readonly version: string; readonly tag: string }[];
  /** The endpoint this one is a new version of (`x-aspec-supersedes` written by this change), by operationId */
  readonly supersedes?: string;
  /** The endpoint that replaces this one (`x-aspec-superseded-by` written by this change), by operationId */
  readonly supersededBy?: string;
  /** A new endpoint version: how its contract differs from the endpoint it supersedes, both read at the head */
  readonly againstSuperseded?: readonly ApiChange[];
  /** Changed copy and response groups the endpoint is a member of */
  readonly groups: readonly string[];
  readonly files: readonly string[];
};

export type DocumentItem = {
  readonly changes: readonly ApiChange[];
  readonly files: readonly string[];
  /** Files whose only change is the derived route index of `openapi.yaml` (the endpoints added, removed or moved) */
  readonly index?: readonly string[];
};

export type RenameItem = {
  readonly id: string;
  readonly kind: 'operation' | 'endpoint-move' | 'model';
  readonly from: string;
  readonly to: string;
  readonly fromFile: string;
  readonly toFile: string;
  /** Generated clients change a method or class name */
  readonly breakingForClients: boolean;
};

export type DecisionItem = {
  readonly id: string;
  readonly migration: string;
  /** The conflict id the resolution closed */
  readonly conflict: string;
  readonly kind: string;
  readonly file: string;
  readonly path: string;
  readonly take: ResolutionTake;
  readonly value?: Json;
  readonly targetMigration?: string;
  readonly note?: string;
  /** The classification of the decided file's change in this diff */
  readonly class: ChangeClass | 'none';
};

export type UnclassifiedEntry = {
  readonly id: string;
  readonly kind: 'file' | 'node' | 'api';
  readonly file?: string;
  readonly pointer?: string;
  readonly before?: Json;
  readonly after?: Json;
};

export type DiffReport = {
  readonly schema: typeof DIFF_SCHEMA;
  readonly base: SideInfo;
  readonly head: SideInfo;
  readonly status: 'complete' | 'partial';
  readonly verdict: Verdict;
  readonly migrations: MigrationsSection;
  readonly policy: readonly PolicyItem[];
  readonly models: readonly ModelItem[];
  readonly groups: readonly GroupItem[];
  readonly endpoints: readonly EndpointItem[];
  readonly document?: DocumentItem;
  readonly renames: readonly RenameItem[];
  readonly decisions: readonly DecisionItem[];
  readonly unclassified: readonly UnclassifiedEntry[];
  /** Completeness ledger: entries counted per kind and per section */
  readonly ledger: {
    readonly files: number;
    readonly nodes: number;
    readonly api: number;
    readonly sections: Readonly<Partial<Record<SectionId, number>>>;
  };
};

export type ChangelogEndpoint = {
  readonly route: string;
  readonly operationId?: string;
  readonly status: EndpointStatus;
  readonly class: ChangeClass | 'none';
  readonly changes: readonly ApiChange[];
  /** The `x-aspec-versions` lines the migration gave the endpoint */
  readonly versions: readonly string[];
  readonly supersedes?: string;
  readonly supersededBy?: string;
  /** A new endpoint version against the endpoint it supersedes (`EndpointItem.againstSuperseded`) */
  readonly againstSuperseded?: readonly ApiChange[];
};

/** A new endpoint created for a breaking change (AD §9.6): its route and the endpoint it supersedes. */
export type NewEndpointVersion = {
  readonly route: string;
  readonly operationId?: string;
  readonly supersedes: string;
};

export type ChangelogEntry = {
  readonly tag: string;
  readonly title?: string;
  /** The commit that appended its inventory line; absent for an unmerged migration (its expected tree) */
  readonly commit?: string;
  readonly partial: boolean;
  readonly endpoints: readonly ChangelogEndpoint[];
  /** Every `x-aspec-versions` line the migration wrote (endpoint revisions, and `v1.0` of new endpoints) */
  readonly revisions: readonly { readonly operationId?: string; readonly route: string; readonly version: string }[];
  /** New endpoints that supersede a deprecated one (AD §9.6) */
  readonly newVersions: readonly NewEndpointVersion[];
  /** Routes of new endpoints that supersede none */
  readonly added: readonly string[];
  readonly deprecated: readonly string[];
  readonly removed: readonly string[];
  readonly models: readonly {
    readonly file: string;
    readonly before?: string;
    readonly after?: string;
    readonly move: ModelMove;
  }[];
  readonly resolutions: readonly DecisionItem[];
};

export type EndpointHistory = {
  readonly route: string;
  readonly operationId?: string;
  readonly file: string;
  readonly supersedes?: string;
  readonly supersededBy?: string;
  readonly versions: readonly {
    readonly version: string;
    readonly tag: string;
    readonly title?: string;
    readonly class?: ChangeClass | 'none';
  }[];
};

export type ModelHistory = {
  readonly file: string;
  readonly versions: readonly {
    readonly version: string;
    readonly tag: string;
    readonly title?: string;
    readonly changes: readonly string[];
  }[];
};

export type ChangelogBy = 'ticket' | 'endpoint' | 'model';

export type Changelog = {
  readonly schema: typeof CHANGELOG_SCHEMA;
  readonly by: ChangelogBy;
  readonly from?: string;
  readonly to: string;
  readonly entries: readonly ChangelogEntry[];
  readonly endpoints: readonly EndpointHistory[];
  readonly models: readonly ModelHistory[];
};
