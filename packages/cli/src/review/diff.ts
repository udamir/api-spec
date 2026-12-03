/**
 * `aspec diff` (AD §13.1): the change between two sides as an API-level summary in the sections of AD §13.1, with the
 * completeness ledger. Pure over loaded sides; `loadRevision`/`loadSide` read them.
 */
import { classifyDocument, classifyEndpoints, type EffectiveModel } from '../compare/index.ts';
import type { Finding } from '../report/index.ts';
import { optional } from '../util/index.ts';
import { decisionsSection } from './decisions.ts';
import { endpointsSection } from './endpoints.ts';
import { nodeEntries, type NodeEntry } from './entries.ts';
import { changedFiles, type ChangedFile } from './files.ts';
import { buildGroups } from './groups.ts';
import { assignLedger } from './ledger.ts';
import { migrationsSection } from './migrations.ts';
import { modelsSection } from './models.ts';
import { policySection } from './policy.ts';
import { detectRenames } from './renames.ts';
import type { Side } from './side.ts';
import {
  DIFF_SCHEMA,
  type DiffReport,
  type DocumentItem,
  type EndpointItem,
  type GroupItem,
  type MigrationsSection,
  type ModelItem,
  type PolicyItem,
  type RenameItem,
} from './types.ts';
import { verdictOf } from './verdict.ts';

export interface DiffInput {
  readonly base: Side;
  readonly head: Side;
  /** RV-016 findings of the recorded-change verification; `undefined` when it was not computed */
  readonly recorded?: readonly Finding[];
}

interface Listed {
  readonly files: readonly ChangedFile[];
  readonly migrations: MigrationsSection;
  readonly policy: readonly PolicyItem[];
  readonly models: readonly ModelItem[];
  readonly groups: readonly GroupItem[];
  readonly endpoints: readonly EndpointItem[];
  readonly document?: DocumentItem;
  readonly renames: readonly RenameItem[];
}

/** The item keys the sections listed (what ledger entries may be assigned to). */
function registryOf(listed: Listed): Set<string> {
  const keys = new Set<string>(['verdict:formatting']);
  const add = (...items: readonly string[]): void => items.forEach((key) => keys.add(key));
  if (listed.migrations.inventoryChanged) add('migrations:inventory');
  add(...listed.migrations.items.map((item) => `migration:${item.file}`));
  if (listed.files.some((file) => file.kind === 'manifest')) add('policy:manifest');
  add(...listed.policy.map((item) => item.id), ...listed.models.map((item) => item.id));
  add(...listed.groups.map((item) => item.id));
  for (const item of listed.endpoints) add(item.id, ...item.files.map((file) => `endpoint-file:${file}`));
  if (listed.document !== undefined) add('document');
  add(...listed.renames.flatMap((item) => [`rename:${item.fromFile}`, `rename:${item.toFile}`]));
  return keys;
}

function bothModels(base: Side, head: Side): { before: EffectiveModel; after: EffectiveModel } | undefined {
  return base.model === undefined || head.model === undefined ? undefined : { before: base.model, after: head.model };
}

/** Files whose changed nodes are all the derived route index of `openapi.yaml`. */
function indexOnlyFiles(nodes: readonly NodeEntry[]): Set<string> {
  const roles = new Map<string, Set<string>>();
  for (const node of nodes) roles.set(node.file, (roles.get(node.file) ?? new Set()).add(node.role));
  return new Set([...roles].filter(([, set]) => set.size === 1 && set.has('root-index')).map(([file]) => file));
}

interface Analysis {
  readonly listed: Listed;
  readonly ledger: ReturnType<typeof assignLedger>;
  readonly bundled: boolean;
}

/** The changes of every kind, the sections built from them and the ledger that checks them. */
function analyse(input: DiffInput): Analysis {
  const { base, head } = input;
  const files = changedFiles(base, head);
  const renames = detectRenames(files);
  const nodes = nodeEntries(files, renames);
  const models = bothModels(base, head);
  const api = models === undefined ? [] : classifyEndpoints(models.before, models.after);
  const document = models === undefined ? [] : classifyDocument(models.before, models.after);
  const endpointMoves = renames.items.filter((item) => item.kind !== 'model');
  const groups = buildGroups(base.tree, head.tree, new Map(endpointMoves.map((item) => [item.fromFile, item.toFile])));
  const bundled = models !== undefined;
  const indexOnly = indexOnlyFiles(nodes);
  const endpoints = endpointsSection({ api, document, files, base, head, groups, bundled, indexOnly });
  const listed: Listed = {
    files,
    migrations: migrationsSection({ base, head, files, ...optional('recorded', input.recorded) }),
    policy: policySection(files, nodes),
    models: modelsSection({ files, renames, nodes, base, head }),
    groups: groups.items,
    endpoints: endpoints.items,
    ...optional('document', endpoints.document),
    renames: renames.items,
  };
  const ledger = assignLedger({ files, nodes, api, document, groups, registry: registryOf(listed) });
  return { listed, ledger, bundled };
}

/** The diff of two loaded sides. */
export function diffSides(input: DiffInput): DiffReport {
  const { base, head } = input;
  const { listed, ledger, bundled } = analyse(input);
  const { migrations, policy, models, groups, endpoints, renames } = listed;
  const document = optional('document', listed.document);
  return {
    schema: DIFF_SCHEMA,
    base: base.info,
    head: head.info,
    status: bundled ? 'complete' : 'partial',
    verdict: verdictOf({ base, head, files: listed.files, endpoints, ...document, models, policy }),
    migrations,
    policy,
    models,
    groups,
    endpoints,
    ...document,
    renames,
    decisions: decisionsSection({ base, head, migrations: migrations.items, endpoints, models }),
    unclassified: ledger.unclassified,
    ledger: { files: ledger.files, nodes: ledger.nodes, api: ledger.api, sections: ledger.sections },
  };
}
