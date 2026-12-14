/**
 * Copy groups: inline schemas with the same `x-aspec-schema` form a copy group whose members must
 * agree structurally (IS-012); responses with the same `x-aspec-response` form a response group (IS-015). The
 * reference member is the most common shape (ties: the first member in path order). In isolated mode a reference to an
 * endpoint copy file (`schemas/<Op><Name>.yaml`) compares by the structural shape of that file's content, so copies
 * that reference their own equal copy files agree. In shared mode the same inline projection or marked payload in two
 * files should be a view (RV-008 `duplicate`).
 */
import type { Tree } from '../../layout/index.ts';
import type { Finding } from '../../report/index.ts';
import { getProp, isJsonObject, isString, pushTo, sha256 } from '../../util/index.ts';
import { treeFinding } from '../finding.ts';
import { endpointCopyFiles, recursiveFiles } from '../models.ts';
import { fileNodes, parsedFiles, treeSchemaNodes, type RefAlias } from '../nodes.ts';
import { fullShape, isProjection, structuralShape } from '../shapes.ts';
import type { Stage, StageContext } from '../types.ts';

const SCHEMA_MARKER = 'x-aspec-schema';
const RESPONSE_MARKER = 'x-aspec-response';

interface Member {
  readonly file: string;
  readonly pointer: string;
  readonly shape: string;
}

interface Drift {
  readonly member: Member;
  readonly reference: Member;
}

/** The most common shape; ties go to the shape seen first (members are in path order). */
function referenceShape(members: readonly Member[]): string {
  const counts = new Map<string, number>();
  for (const member of members) counts.set(member.shape, (counts.get(member.shape) ?? 0) + 1);
  return [...counts].reduce((best, entry) => (entry[1] > best[1] ? entry : best))[0];
}

/** Members whose shape differs from their group's reference shape. */
function drifts(groups: ReadonlyMap<string, readonly Member[]>): Drift[] {
  return [...groups.values()].flatMap((members) => {
    const shape = referenceShape(members);
    const reference = members.find((member) => member.shape === shape);
    /* v8 ignore next -- the reference shape is the shape of a member */
    if (reference === undefined) return [];
    return members.filter((member) => member.shape !== shape).map((member) => ({ member, reference }));
  });
}

function driftFinding(tree: Tree, rule: string, template: string, drift: Drift): Finding {
  const { member, reference } = drift;
  const related = [{ file: reference.file, pointer: reference.pointer, role: 'reference-member' }];
  return treeFinding(tree, rule, { template, file: member.file, pointer: member.pointer, related });
}

/** Isolated mode: endpoint copy files (not recursive) stand for the structural shape of their content. */
function copyAlias(ctx: StageContext): RefAlias | undefined {
  if (ctx.manifest.sharing !== 'isolated') return undefined;
  const { tree } = ctx;
  const graph = ctx.graph();
  const recursive = recursiveFiles(tree, graph);
  const copies = endpointCopyFiles(tree, graph);
  const contents = new Map(
    [...tree.files].flatMap(([path, file]) => (copies.has(path) && !recursive.has(path) ? [[path, file.content]] : [])),
  );
  const memo = new Map<string, string>();
  const alias: RefAlias = (path) => {
    const content = contents.get(path);
    if (content === undefined) return undefined;
    const known = memo.get(path);
    if (known !== undefined) return known;
    // a file that is not recursive is not reached again from its own content, so this recursion ends
    const stand = `copy:${sha256(structuralShape(content, path, alias))}`;
    memo.set(path, stand);
    return stand;
  };
  return alias;
}

function schemaGroups(tree: Tree, alias?: RefAlias): Map<string, Member[]> {
  const groups = new Map<string, Member[]>();
  for (const node of treeSchemaNodes(tree)) {
    const marker = getProp(node.value, SCHEMA_MARKER);
    if (!isString(marker)) continue;
    pushTo(groups, marker, {
      file: node.file.path,
      pointer: node.pointer,
      shape: structuralShape(node.value, node.file.path, alias),
    });
  }
  return groups;
}

function responseGroups(tree: Tree, alias?: RefAlias): Map<string, Member[]> {
  const groups = new Map<string, Member[]>();
  for (const file of parsedFiles(tree)) {
    for (const node of fileNodes(file)) {
      const { value, context } = node;
      if (!isJsonObject(value) || context.kind !== 'object' || context.type !== 'Response') continue;
      const marker = getProp(value, RESPONSE_MARKER);
      if (!isString(marker)) continue;
      pushTo(groups, marker, {
        file: file.path,
        pointer: node.pointer,
        shape: fullShape(value, file.path, RESPONSE_MARKER, alias),
      });
    }
  }
  return groups;
}

/** Shared mode: the same projection or marked payload in endpoint files of two or more files. */
function duplicates(tree: Tree): Finding[] {
  const groups = new Map<string, Member[]>();
  for (const node of treeSchemaNodes(tree)) {
    if (node.file.kind !== 'endpoint') continue;
    const namedInline = !isString(getProp(node.value, '$ref')) && isString(getProp(node.value, SCHEMA_MARKER));
    if (!isProjection(node.value) && !namedInline) continue;
    const shape = fullShape(node.value, node.file.path, '');
    pushTo(groups, shape, { file: node.file.path, pointer: node.pointer, shape });
  }
  return [...groups.values()].flatMap((members) => {
    const [first] = members;
    const others = members.filter((member) => member.file !== first?.file);
    if (first === undefined || others.length === 0) return [];
    return others.map((member) => driftFinding(tree, 'RV-008', 'duplicate', { member, reference: first }));
  });
}

export const COPIES_STAGE: Stage = {
  id: 'copies',
  rules: ['IS-012', 'IS-015', 'RV-008'],
  needs: [],
  mandatory: true,
  run(ctx) {
    const { tree } = ctx;
    const alias = copyAlias(ctx);
    const findings = [
      ...drifts(schemaGroups(tree, alias)).map((drift) => driftFinding(tree, 'IS-012', 'copy-drift', drift)),
      ...drifts(responseGroups(tree, alias)).map((drift) => driftFinding(tree, 'IS-015', 'response-drift', drift)),
      ...(ctx.manifest.sharing === 'shared' ? duplicates(tree) : []),
    ];
    return { findings };
  },
};
