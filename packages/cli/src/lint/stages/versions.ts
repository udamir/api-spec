/**
 * Version-link and view rules that need only the tree: supersede links between endpoint versions are
 * two-sided and name existing endpoints, and a superseded endpoint is deprecated (RV-010); a shared view is used by two or more operations unless it is an error model, a public model (no user), recursive, a discriminator mapping target or,
 * in isolated mode, an endpoint copy file (RV-008 `single-use`): those cannot be inlined.
 */
import { reach, usersOf } from '../../graph/index.ts';
import { filesOfKind, formatRoute, type Tree, type TreeFile } from '../../layout/index.ts';
import type { Finding } from '../../report/index.ts';
import { childPointer, getAtPointer, isString, type Json } from '../../util/index.ts';
import { treeFinding } from '../finding.ts';
import { endpointCopyFiles, errorModels, mappingTargets, recursiveFiles } from '../models.ts';
import type { Stage, StageContext } from '../types.ts';

const SUPERSEDED_BY = 'x-aspec-superseded-by';
const SUPERSEDES = 'x-aspec-supersedes';
function reverse(key: string): string {
  return key === SUPERSEDED_BY ? SUPERSEDES : SUPERSEDED_BY;
}

function member(file: TreeFile, key: string): Json | undefined {
  return getAtPointer(file.value, childPointer('', key));
}

/** Endpoints by operationId and by route (`GET /orders`): a link may name either. */
function endpointIndex(tree: Tree): ReadonlyMap<string, TreeFile> {
  const index = new Map<string, TreeFile>();
  for (const file of filesOfKind(tree, 'endpoint')) {
    if (file.name !== undefined) index.set(file.name, file);
    if (file.route !== undefined) index.set(formatRoute(file.route), file);
  }
  return index;
}

function names(file: TreeFile): readonly string[] {
  return [file.name ?? '', file.route === undefined ? '' : formatRoute(file.route)].filter((name) => name !== '');
}

/** Whether the endpoint a link names links back to `file`. */
function isPaired(file: TreeFile, key: string, target: TreeFile | undefined): boolean {
  const back = target === undefined ? undefined : member(target, reverse(key));
  return isString(back) && names(file).includes(back);
}

function linkFindings(tree: Tree, file: TreeFile, index: ReadonlyMap<string, TreeFile>): Finding[] {
  return [SUPERSEDED_BY, SUPERSEDES].flatMap((key) => {
    const value = member(file, key);
    if (value === undefined) return [];
    const paired = isPaired(file, key, isString(value) ? index.get(value) : undefined);
    const notDeprecated = key === SUPERSEDED_BY && member(file, 'deprecated') !== true;
    const at = { file: file.path, pointer: `/${key}`, actual: value };
    return [
      ...(paired ? [] : [treeFinding(tree, 'RV-010', { ...at, template: 'links' })]),
      ...(notDeprecated ? [treeFinding(tree, 'RV-010', { ...at, template: 'not-deprecated', pointer: '' })] : []),
    ];
  });
}

function memberOfEntity(file: TreeFile): boolean {
  return typeof getAtPointer(file.content, '/x-postgresql-table') === 'string';
}

function singleUse(ctx: StageContext): Finding[] {
  const { tree } = ctx;
  const graph = ctx.graph();
  const copies = ctx.manifest.sharing === 'isolated' ? [...endpointCopyFiles(tree, graph).keys()] : [];
  const exempt = new Set([
    ...errorModels(tree, graph),
    ...recursiveFiles(tree, graph),
    ...mappingTargets(tree, graph),
    ...copies,
  ]);
  const modelFiles = filesOfKind(tree, 'schema-model');
  const operations = ctx.manifest.sharing === 'shared' ? reach(tree, graph) : undefined;
  const entities = new Set(modelFiles.filter(memberOfEntity).map((file) => file.path));
  return modelFiles.flatMap((file) => {
    const direct = usersOf(graph, file.path);
    const users = operations === undefined ? direct : (operations.get(file.path) ?? []);
    if (file.folder !== 'schemas' || exempt.has(file.path) || users.length !== 1) return [];
    if (entities.has(file.path) || direct.some((user) => entities.has(user))) return [];
    const related = users.map((user) => ({ file: user, role: 'user' }));
    return [treeFinding(tree, 'RV-008', { template: 'single-use', file: file.path, pointer: '', related })];
  });
}

export const VERSIONS_STAGE: Stage = {
  id: 'versions',
  rules: ['RV-008', 'RV-010'],
  needs: [],
  mandatory: true,
  run(ctx) {
    const index = endpointIndex(ctx.tree);
    const links = filesOfKind(ctx.tree, 'endpoint').flatMap((file) => linkFindings(ctx.tree, file, index));
    return { findings: [...links, ...singleUse(ctx)] };
  },
};
