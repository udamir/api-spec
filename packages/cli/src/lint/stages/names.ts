/**
 * Name rules (AD §11.3 Names, §5.5 root index): canonical encoding of every file and folder name (TR-003, safe fix: a
 * root rename), no collision after ASCII case folding (TR-004), one endpoint per route (TR-010), one schema per public
 * name (TR-013), the name and path length budgets (TR-015), and the root index of `openapi.yaml` equal to the one
 * derived from the endpoint files (TR-016, fixed by re-applying).
 */
import { componentTable } from '../../assemble/index.ts';
import {
  ROOT_FILE,
  buildRootIndex,
  filesOfKind,
  pathBudget,
  rootIndexOf,
  routeKey,
  sameRootIndex,
  type Manifest,
  type Tree,
} from '../../layout/index.ts';
import type { Finding } from '../../report/index.ts';
import { MAX_NAME_BYTES, asciiFold, byteLength, decodeName, encodeName, isCanonicalName } from '../../store/index.ts';
import { getProp, isString, sortCodePoint } from '../../util/index.ts';
import { treeFinding } from '../finding.ts';
import { treeSchemaNodes } from '../nodes.ts';
import type { Stage } from '../types.ts';

const YAML = '.yaml';

function nameOf(segment: string, last: boolean): string {
  return last && segment.endsWith(YAML) ? segment.slice(0, -YAML.length) : segment;
}

function canonicalSegment(segment: string, last: boolean): string {
  const name = nameOf(segment, last);
  const canonical = encodeName(decodeName(name) ?? name);
  return last && segment.endsWith(YAML) ? `${canonical}${YAML}` : canonical;
}

/** The path with every segment in canonical encoding (`undefined` when it already is). */
export function canonicalPath(path: string): string | undefined {
  const segments = path.split('/');
  const fixed = segments.map((segment, index) => canonicalSegment(segment, index === segments.length - 1));
  const ok = segments.every((segment, index) => isCanonicalName(nameOf(segment, index === segments.length - 1)));
  return ok ? undefined : fixed.join('/');
}

function encodingFindings(tree: Tree): Finding[] {
  return [...tree.files.keys()].flatMap((path) => {
    const expected = canonicalPath(path);
    return expected === undefined
      ? []
      : [treeFinding(tree, 'TR-003', { template: 'name-encoding', file: path, pointer: '', actual: path, expected })];
  });
}

/** Every file path and folder path of the tree. */
function treePaths(tree: Tree): readonly string[] {
  const out = new Set<string>();
  for (const path of tree.files.keys()) {
    const segments = path.split('/');
    for (let length = 1; length <= segments.length; length++) out.add(segments.slice(0, length).join('/'));
  }
  return sortCodePoint(out);
}

/** Every item whose key an earlier item already has, paired with that earlier item. */
function collisions<T>(items: readonly T[], key: (item: T) => string): (readonly [T, T])[] {
  const first = new Map<string, T>();
  const out: (readonly [T, T])[] = [];
  for (const item of items) {
    const seen = first.get(key(item));
    if (seen === undefined) first.set(key(item), item);
    else out.push([item, seen]);
  }
  return out;
}

function caseFindings(tree: Tree): Finding[] {
  return collisions(treePaths(tree), asciiFold).map(([path, first]) =>
    treeFinding(tree, 'TR-004', {
      template: 'case-collision',
      file: path,
      pointer: '',
      related: [{ file: first, role: 'collides-with' }],
    }),
  );
}

function routeFindings(tree: Tree): Finding[] {
  const routes = filesOfKind(tree, 'endpoint').flatMap((file) =>
    file.route === undefined ? [] : [{ path: file.path, key: routeKey(file.route) }],
  );
  return collisions(routes, (route) => route.key).map(([{ path }, { path: first }]) =>
    treeFinding(tree, 'TR-010', {
      template: 'route-collision',
      file: path,
      pointer: '/x-aspec-endpoint',
      related: [{ file: first, role: 'same-route' }],
    }),
  );
}

function schemaNameFindings(tree: Tree): Finding[] {
  const table = componentTable(tree);
  const files = table.collisions.flatMap((collision) =>
    collisions(collision.files, () => collision.name).map(([file, first]) =>
      treeFinding(tree, 'TR-013', {
        template: 'file-name',
        file,
        pointer: '',
        related: [{ file: first, role: 'same-name' }],
      }),
    ),
  );
  const markers = treeSchemaNodes(tree).flatMap((node) => {
    const marker = getProp(node.value, 'x-aspec-schema');
    const owner = isString(marker) ? table.byName.get(marker) : undefined;
    if (!isString(marker) || owner === undefined || owner === node.file.path) return [];
    const at = { file: node.file.path, pointer: `${node.pointer}/x-aspec-schema`, actual: marker };
    return [treeFinding(tree, 'TR-013', { ...at, template: 'marker', related: [{ file: owner, role: 'same-name' }] })];
  });
  return [...files, ...markers];
}

function lengthFindings(tree: Tree, manifest: Manifest): Finding[] {
  const budget = pathBudget(manifest.layout.clonePrefixLength);
  return treePaths(tree).flatMap((path) => {
    const name = path.slice(path.lastIndexOf('/') + 1);
    const at = { file: path, pointer: '', actual: path };
    return [
      ...(byteLength(name) > MAX_NAME_BYTES
        ? [treeFinding(tree, 'TR-015', { ...at, template: 'name', vars: { limit: MAX_NAME_BYTES } })]
        : []),
      ...(path.length > budget
        ? [treeFinding(tree, 'TR-015', { ...at, template: 'path', vars: { limit: budget } })]
        : []),
    ];
  });
}

function rootIndexFindings(tree: Tree): Finding[] {
  const root = tree.files.get(ROOT_FILE);
  if (root?.parsed !== true) return [];
  const endpoints = filesOfKind(tree, 'endpoint').flatMap((file) =>
    file.route === undefined ? [] : [{ file: file.path, route: file.route }],
  );
  const expected = buildRootIndex(endpoints);
  const actual = rootIndexOf(root.value);
  if (sameRootIndex(actual, expected)) return [];
  return [treeFinding(tree, 'TR-016', { template: 'root-index', file: ROOT_FILE, pointer: '', actual, expected })];
}

export const NAMES_STAGE: Stage = {
  id: 'names',
  rules: ['TR-003', 'TR-004', 'TR-010', 'TR-013', 'TR-015', 'TR-016'],
  needs: [],
  mandatory: true,
  run: (ctx) => ({
    findings: [
      ...encodingFindings(ctx.tree),
      ...caseFindings(ctx.tree),
      ...routeFindings(ctx.tree),
      ...schemaNameFindings(ctx.tree),
      ...lengthFindings(ctx.tree, ctx.manifest),
      ...rootIndexFindings(ctx.tree),
    ],
  }),
};
