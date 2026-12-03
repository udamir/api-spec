/**
 * Schema rules on tree files (AD §5.5, §5.3, §5.8, §11.3): no schema identifiers or foreign dialects (SC-010; the
 * document's `jsonSchemaDialect` in `openapi.yaml` absent or the OpenAPI 3.1 base dialect); every
 * discriminator lists every selectable schema in `mapping` (SC-011, safe fix); a reference into `types/` or to an
 * error model carries annotation siblings only (SC-012).
 */
import { ROOT_FILE, type Tree } from '../../layout/index.ts';
import type { Finding } from '../../report/index.ts';
import { resolveReference } from '../../revision/index.ts';
import {
  childPointer,
  getObject,
  getProp,
  isJsonArray,
  isJsonObject,
  isString,
  objectFromEntries,
  type Json,
  type JsonObject,
} from '../../util/index.ts';
import { treeFinding } from '../finding.ts';
import { errorModels } from '../models.ts';
import { treeSchemaNodes, type SchemaNode } from '../nodes.ts';
import type { Stage, StageContext } from '../types.ts';

const IDENTIFIERS: readonly (readonly [string, string])[] = [
  ['$id', 'id'],
  ['$anchor', 'anchor'],
  ['$dynamicRef', 'dynamic-ref'],
  ['$dynamicAnchor', 'dynamic-anchor'],
];
const DIALECTS: ReadonlySet<string> = new Set([
  'https://json-schema.org/draft/2020-12/schema',
  'https://spec.openapis.org/oas/3.1/dialect/base',
]);
/** The only `jsonSchemaDialect` a tree may declare (AD §5.8). */
const BASE_DIALECT = 'https://spec.openapis.org/oas/3.1/dialect/base';
/** The siblings a reference into `types/` or to an error model may carry: annotations only (SC-012). */
export const TYPE_SIBLINGS: ReadonlySet<string> = new Set([
  '$ref',
  '$comment',
  'deprecated',
  'description',
  'examples',
  'readOnly',
  'title',
  'writeOnly',
]);

function identifierFindings(tree: Tree, node: SchemaNode): Finding[] {
  const at = (template: string, key: string, actual: Json): Finding =>
    treeFinding(tree, 'SC-010', { template, file: node.file.path, pointer: childPointer(node.pointer, key), actual });
  const found = IDENTIFIERS.flatMap(([key, template]) => {
    const value = getProp(node.value, key);
    return value === undefined ? [] : [at(template, key, value)];
  });
  const dialect = getProp(node.value, '$schema');
  const foreign = dialect !== undefined && !(isString(dialect) && DIALECTS.has(dialect));
  return foreign ? [...found, at('foreign-schema', '$schema', dialect)] : found;
}

/** A `jsonSchemaDialect` in `openapi.yaml` other than the base dialect: every schema would be read in another one. */
function documentDialectFinding(tree: Tree): Finding[] {
  const root = tree.files.get(ROOT_FILE)?.value;
  const dialect = isJsonObject(root) ? getProp(root, 'jsonSchemaDialect') : undefined;
  if (dialect === undefined || dialect === BASE_DIALECT) return [];
  return [
    treeFinding(tree, 'SC-010', {
      template: 'foreign-dialect',
      file: ROOT_FILE,
      pointer: '/jsonSchemaDialect',
      actual: dialect,
      expected: BASE_DIALECT,
    }),
  ];
}

function sameTarget(from: string, a: string, b: string): boolean {
  const left = resolveReference(from, a);
  const right = resolveReference(from, b);
  return left.ok && right.ok && left.file === right.file && left.pointer === right.pointer;
}

function memberRef(member: Json): string[] {
  const ref = isJsonObject(member) ? getProp(member, '$ref') : undefined;
  return isString(ref) ? [ref] : [];
}

function selectableRefs(schema: JsonObject): readonly string[] {
  return ['oneOf', 'anyOf'].flatMap((key) => {
    const members = getProp(schema, key);
    return isJsonArray(members) ? members.flatMap(memberRef) : [];
  });
}

/** The implicit mapping entries a discriminator lacks: component name → reference. */
function missingEntries(tree: Tree, node: SchemaNode, mapping: JsonObject): (readonly [string, Json])[] {
  const from = node.file.path;
  const values = Object.values(mapping).filter(isString);
  return selectableRefs(node.value).flatMap((ref) => {
    if (values.some((value) => value === ref || sameTarget(from, value, ref))) return [];
    const resolved = resolveReference(from, ref);
    const name = resolved.ok ? tree.files.get(resolved.file)?.name : undefined;
    return name === undefined ? [] : [[name, ref] as const];
  });
}

function mappingFinding(tree: Tree, node: SchemaNode): Finding[] {
  const discriminator = getObject(node.value, 'discriminator');
  if (discriminator === undefined) return [];
  const mapping = getObject(discriminator, 'mapping');
  const missing = missingEntries(tree, node, mapping ?? {});
  if (missing.length === 0) return [];
  return [
    treeFinding(tree, 'SC-011', {
      template: 'implicit-mapping',
      vars: { count: missing.length },
      file: node.file.path,
      pointer: childPointer(node.pointer, 'discriminator'),
      actual: mapping ?? null,
      expected: objectFromEntries(missing),
    }),
  ];
}

function siblingFinding(ctx: StageContext, node: SchemaNode, errors: ReadonlySet<string>): Finding[] {
  const ref = getProp(node.value, '$ref');
  const resolved = isString(ref) ? resolveReference(node.file.path, ref) : undefined;
  if (resolved?.ok !== true) return [];
  const target = ctx.tree.files.get(resolved.file);
  if (target?.folder !== 'types' && !errors.has(resolved.file)) return [];
  const extra = Object.keys(node.value).filter((key) => !TYPE_SIBLINGS.has(key) && !key.startsWith('x-'));
  if (extra.length === 0) return [];
  const related = [{ file: resolved.file, role: 'target' }];
  const input = { template: 'validation-sibling', file: node.file.path, pointer: node.pointer, actual: extra, related };
  return [treeFinding(ctx.tree, 'SC-012', input)];
}

export const SCHEMAS_STAGE: Stage = {
  id: 'schemas',
  rules: ['SC-010', 'SC-011', 'SC-012'],
  needs: [],
  mandatory: true,
  run(ctx) {
    const { tree } = ctx;
    const errors = errorModels(tree, ctx.graph());
    const findings = documentDialectFinding(tree);
    findings.push(
      ...treeSchemaNodes(tree).flatMap((node) => [
        ...identifierFindings(tree, node),
        ...mappingFinding(tree, node),
        ...siblingFinding(ctx, node, errors),
      ]),
    );
    return { findings };
  },
};
