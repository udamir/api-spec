/**
 * K4 and K5 (AD §9.7): the replayed migration applied on the target goes through apply's gate (RV-006, then `check`).
 * A blocking finding the migration on its old base did not have is caused by the combination: RV-006 (an endpoint the
 * target published meanwhile now changes in a breaking way) is K5, any other blocking finding K4. Each is attributed to
 * the change that wrote the node (else to the first change of a group whose file reaches the endpoint, else to the first
 * change of the migration) and becomes a conflict block, unless its id was resolved before.
 */
import { buildGraph, reach } from '../graph/index.ts';
import { formatRoute, type Layout, type Tree } from '../layout/index.ts';
import {
  migrationGate,
  stableKey,
  treeOfFiles,
  type ChangeGroup,
  type ChangeLocation,
  type ConflictBlock,
  type ExpectedOk,
  type GateCheck,
  type GateResult,
  type Migration,
} from '../migrate/index.ts';
import type { Finding } from '../report/index.ts';
import { CHANGE_LISTS } from '../revision/index.ts';
import { optional, sortCodePoint } from '../util/index.ts';
import { conflictId } from './ids.ts';
import { nodeOf } from './nodes.ts';

export interface RuleConflictInput {
  /** The replayed migration on the target, applied */
  readonly result: ExpectedOk;
  /** The migration on its old base, applied (`undefined` when it no longer applies there) */
  readonly before?: ExpectedOk;
  readonly migration: Migration;
  readonly layout: Layout;
  readonly check?: GateCheck;
  /** Ids already resolved: not raised again */
  readonly resolved: ReadonlySet<string>;
}

type Reached = ReadonlyMap<string, readonly string[]>;

export interface RuleConflicts {
  readonly gate: GateResult;
  readonly blocks: readonly ConflictBlock[];
}

function versionsOf(expected: readonly ExpectedOk[]): Set<string> {
  const files = expected.flatMap((item) => [...item.base.state.values(), ...item.derived.state.values()]);
  return new Set(files.flatMap((file) => (file.model === undefined ? [] : [file.model.version])));
}

/** The first change of a group: its first item, or the group itself for `new` and `delete`. */
function firstChange(group: ChangeGroup, index: number): ChangeLocation {
  if (group.new === true || group.delete === true)
    return { group: index, list: group.delete === true ? 'delete' : 'new', index: 0 };
  /* v8 ignore next -- a group without new or delete has an item */
  const list = CHANGE_LISTS.find((name) => (group[name] ?? []).length > 0) ?? 'add';
  return { group: index, list, index: 0 };
}

/** The group a finding is about: the one that wrote its node, else one whose file is the endpoint's or reaches it. */
function locationOf(
  finding: Finding,
  migration: Migration,
  reached: ReadonlyMap<string, readonly string[]>,
): ChangeLocation {
  const change = finding.location.change;
  if (change !== undefined) return { group: change.group, list: change.list, index: change.index };
  const file = finding.location.file ?? '';
  const index = migration.changes.findIndex(
    (group) => group.file === file || (reached.get(group.file) ?? []).includes(file),
  );
  const at = Math.max(index, 0);
  /* v8 ignore next -- a migration that reaches the gate has a group */
  const group = migration.changes[at] ?? { file };
  return firstChange(group, at);
}

function pathAt(migration: Migration, location: ChangeLocation): { file: string; path: string } {
  const group = migration.changes[location.group];
  /* v8 ignore next -- locations come from this migration */
  if (group === undefined) return { file: '', path: '' };
  const list = location.list === 'new' || location.list === 'delete' ? undefined : location.list;
  const item = list === undefined ? undefined : group[list]?.[location.index];
  return { file: group.file, path: item?.path ?? '' };
}

/** Blocking findings of the result the migration on its old base did not have. */
async function freshFindings(input: RuleConflictInput, gate: GateResult): Promise<Finding[]> {
  if (input.before === undefined) return [...gate.blocking];
  const before = await migrationGate({
    expected: input.before,
    layout: input.layout,
    tag: input.migration.tag,
    ...optional('check', input.check),
  });
  const versions = versionsOf([input.result, input.before]);
  const known = new Set(before.blocking.map((item) => stableKey(item, versions)));
  return gate.blocking.filter((item) => !known.has(stableKey(item, versions)));
}

/** The conflict block of a finding the combination caused. */
function blockOf(input: RuleConflictInput, finding: Finding, graph: { tree: Tree; reached: Reached }): ConflictBlock {
  const { result, migration } = input;
  const kind = finding.rule === 'RV-006' ? 'K5' : 'K4';
  const change = locationOf(finding, migration, graph.reached);
  const { file, path } = pathAt(migration, change);
  const files = [finding.location.file ?? '', file, ...(graph.reached.get(file) ?? [])];
  const routes = files.flatMap((item) => {
    const route = graph.tree.files.get(item)?.route;
    return route === undefined ? [] : [formatRoute(route)];
  });
  const endpoints = sortCodePoint([...new Set(routes)]);
  return {
    id: conflictId({ kind, file, path }),
    kind,
    file,
    path,
    change,
    ...optional('target', nodeOf(result.base.state.get(file), path)),
    ...optional('migration', nodeOf(result.derived.state.get(file), path)),
    ...(endpoints.length === 0 ? {} : { endpoints }),
    note: `${finding.rule} ${finding.message.template}`,
  };
}

/** The gate of the replayed migration and the K4/K5 blocks of findings the combination caused. */
export async function ruleConflicts(input: RuleConflictInput): Promise<RuleConflicts> {
  const { result, layout, migration } = input;
  const gate = await migrationGate({ expected: result, layout, tag: migration.tag, ...optional('check', input.check) });
  const fresh = await freshFindings(input, gate);
  if (fresh.length === 0) return { gate, blocks: [] };
  const tree = await treeOfFiles(result.files, layout);
  const reached = reach(tree, buildGraph(tree));
  const blocks = new Map<string, ConflictBlock>();
  for (const block of fresh.map((finding) => blockOf(input, finding, { tree, reached })))
    if (!input.resolved.has(block.id) && !blocks.has(block.id)) blocks.set(block.id, block);
  return { gate, blocks: [...blocks.values()] };
}
