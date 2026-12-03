/**
 * The reference direction (AD §4.2, RV-015): references go `api → schemas → types`. An endpoint may reference its own
 * `_examples/`, `schemas/`, `examples/` and `types/` (security schemes only by name); `schemas/` may reference
 * `schemas/` and `types/`; `examples/`, `securitySchemes/`, `types/` and endpoint example files reference nothing; no
 * endpoint references an endpoint; files never reference each other in a cycle, except a recursive group: a cycle
 * whose members are all schema model files in `schemas/` (mutually recursive schemas, each a file by AD §4.5; user
 * decision D6). A cycle that crosses folders stays an error. `openapi.yaml` is outside the direction. Pure: findings
 * from a tree and its graph.
 */
import { filesOfKind, type Tree, type TreeFile } from '../layout/index.ts';
import { createFinding, createRuleRegistry, type Finding } from '../report/index.ts';
import { RV_RULES } from '../revision/index.ts';
import { optional } from '../util/index.ts';
import { fileCycles } from './analysis.ts';
import type { RefGraph, ResolvedEdge } from './graph.ts';

const RV015 = createRuleRegistry(RV_RULES).require('RV-015');

type Role = 'root' | 'endpoint' | 'endpoint-examples' | 'schemas' | 'examples' | 'securitySchemes' | 'types';

function roleOf(file: TreeFile): Role {
  if (file.folder !== 'api') return file.folder;
  return file.kind === 'endpoint-examples' ? 'endpoint-examples' : 'endpoint';
}

/** The roles each role may reference (AD §4.2 table). */
const MAY_REFERENCE: Readonly<Record<Role, ReadonlySet<Role>>> = {
  root: new Set(['root', 'endpoint', 'endpoint-examples', 'schemas', 'examples', 'securitySchemes', 'types']),
  endpoint: new Set(['endpoint-examples', 'schemas', 'examples', 'types']),
  'endpoint-examples': new Set(),
  schemas: new Set(['schemas', 'types']),
  examples: new Set(),
  securitySchemes: new Set(),
  types: new Set(),
};

function folderOf(path: string): string {
  return path.slice(0, path.lastIndexOf('/'));
}

/** The RV-015 template an edge breaks, if any. */
function violation(from: TreeFile, to: TreeFile): string | undefined {
  const source = roleOf(from);
  const target = roleOf(to);
  if (source === 'endpoint' && target === 'endpoint') return 'endpoint-to-endpoint';
  if (!MAY_REFERENCE[source].has(target)) return 'direction';
  const ownExamples = `${folderOf(from.path)}/_examples`;
  return source === 'endpoint' && target === 'endpoint-examples' && folderOf(to.path) !== ownExamples
    ? 'foreign-examples'
    : undefined;
}

function edgeFinding(tree: Tree, edge: ResolvedEdge): Finding[] {
  const from = tree.files.get(edge.from);
  const to = tree.files.get(edge.target.file);
  /* v8 ignore next -- a resolved edge goes between files of the tree */
  if (from === undefined || to === undefined) return [];
  if (edge.from === edge.target.file) return [];
  const template = violation(from, to);
  if (template === undefined) return [];
  return [
    createFinding(RV015, {
      template,
      file: edge.from,
      pointer: edge.pointer,
      ...optional('range', from.ranges.get(edge.pointer)),
      related: [{ file: edge.target.file, role: 'target' }],
    }),
  ];
}

/** A recursive group (AD §4.2, §4.5): every member is a schema model file in `schemas/`. */
export function isRecursiveGroup(tree: Tree, members: readonly string[]): boolean {
  const models = new Set(
    filesOfKind(tree, 'schema-model')
      .filter((file) => file.folder === 'schemas')
      .map((file) => file.path),
  );
  return members.every((member) => models.has(member));
}

function cycleFinding(members: readonly string[]): Finding {
  const [first, ...rest] = members;
  return createFinding(RV015, {
    template: 'cycle',
    ...optional('file', first),
    pointer: '',
    related: rest.map((file) => ({ file, role: 'cycle-member' })),
  });
}

/** RV-015 findings of a tree: references against the direction and cycles between files other than recursive groups. */
export function directionFindings(tree: Tree, graph: RefGraph): readonly Finding[] {
  const edges = [...graph.outgoing.values()].flat().flatMap((edge) => edgeFinding(tree, edge));
  const cycles = fileCycles(tree, graph)
    .filter((members) => !isRecursiveGroup(tree, members))
    .map(cycleFinding);
  return [...edges, ...cycles];
}
