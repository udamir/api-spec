/**
 * Projection shape (AD §5.3, ME rules): a projection is a `$ref` to a schema file with sibling keywords that only narrow
 * it. A sibling may not loosen or retype its target (ME-004); a field is not both required and excluded (by the
 * projection or by its target, whose `allOf` parts and their references count), and a required field is defined
 * somewhere (ME-007); `false` excludes a property only inside a projection (ME-009); a projection that
 * adds a scalar field is suspicious (ME-010); a closed projection keeps only fields its target defines (ME-011).
 */
import type { Tree } from '../../layout/index.ts';
import type { Finding, FindingInput } from '../../report/index.ts';
import { resolveReference } from '../../revision/index.ts';
import {
  childPointer,
  deepEqual,
  getAtPointer,
  getObject,
  getProp,
  isFiniteNumber,
  isJsonArray,
  isJsonObject,
  isString,
  optional,
  type Json,
  type JsonObject,
} from '../../util/index.ts';
import { treeFinding } from '../finding.ts';
import { treeSchemaNodes, type SchemaNode } from '../nodes.ts';
import type { Stage } from '../types.ts';

/** Keywords whose larger value is looser (`max*`), and whose smaller value is looser (`min*`). */
const UPPER = ['maximum', 'exclusiveMaximum', 'maxLength', 'maxItems', 'maxProperties'];
const LOWER = ['minimum', 'exclusiveMinimum', 'minLength', 'minItems', 'minProperties'];
const COMPOSED = ['allOf', 'anyOf', 'oneOf', '$ref', 'additionalProperties', 'patternProperties'];

interface Projection {
  readonly node: SchemaNode;
  readonly target: JsonObject;
  /** The target's file and file pointer */
  readonly at: { readonly file: string; readonly pointer: string };
}

interface Pair {
  /** Pointer of the sibling schema in its file */
  readonly pointer: string;
  readonly sibling: JsonObject;
  readonly target: JsonObject;
}

interface RequiredWalk {
  readonly tree: Tree;
  /** Schemas already walked (a reference cycle is followed once) */
  readonly seen: Set<JsonObject>;
}

interface Referenced {
  /** The target file and the file pointer of the reference */
  readonly file: string;
  readonly pointer: string;
  readonly schema: JsonObject;
}

/** The schema a reference written in `file` names, with the file it is in. */
function referencedSchema(tree: Tree, file: string, ref: Json | undefined): Referenced | undefined {
  const resolved = isString(ref) ? resolveReference(file, ref) : undefined;
  if (resolved?.ok !== true) return undefined;
  const model = tree.files.get(resolved.file)?.model;
  const schema = model === undefined ? undefined : getAtPointer(model.content, resolved.rest);
  return isJsonObject(schema) ? { file: resolved.file, pointer: resolved.pointer, schema } : undefined;
}

function projectionOf(tree: Tree, node: SchemaNode): Projection | undefined {
  const target = referencedSchema(tree, node.file.path, getProp(node.value, '$ref'));
  if (target === undefined || Object.keys(node.value).length < 2) return undefined;
  return { node, target: target.schema, at: { file: target.file, pointer: target.pointer } };
}

/** The names a schema requires: its own `required`, its `allOf` parts' and those of the schemas they reference. */
function requiredNames(walk: RequiredWalk, file: string, schema: JsonObject): string[] {
  if (walk.seen.has(schema)) return [];
  walk.seen.add(schema);
  const own = getProp(schema, 'required');
  const parts = getProp(schema, 'allOf');
  const referenced = referencedSchema(walk.tree, file, getProp(schema, '$ref'));
  return [
    ...(isJsonArray(own) ? own.filter(isString) : []),
    ...(isJsonArray(parts) ? parts.filter(isJsonObject).flatMap((part) => requiredNames(walk, file, part)) : []),
    ...(referenced === undefined ? [] : requiredNames(walk, referenced.file, referenced.schema)),
  ];
}

/** The projection's exclusions of fields its target requires (the render bundle would drop them from `required`). */
function targetRequiredFindings(tree: Tree, projection: Projection): Finding[] {
  const { node, target, at } = projection;
  const own = getProp(node.value, 'required');
  const listed = new Set(isJsonArray(own) ? own.filter(isString) : []);
  const properties = getObject(node.value, 'properties') ?? {};
  const required = new Set(requiredNames({ tree, seen: new Set() }, at.file, target));
  return [...required]
    .filter((name) => getProp(properties, name) === false && !listed.has(name))
    .map((name) =>
      treeFinding(tree, 'ME-007', {
        template: 'target-required-excluded',
        file: node.file.path,
        pointer: childPointer(childPointer(node.pointer, 'properties'), name),
        actual: name,
        related: [{ file: at.file, pointer: at.pointer, role: 'target' }],
      }),
    );
}

function boundLoosens(key: string, sibling: Json, target: Json): boolean {
  if (!isFiniteNumber(sibling) || !isFiniteNumber(target)) return false;
  return UPPER.includes(key) ? sibling > target : LOWER.includes(key) && sibling < target;
}

function enumLoosens(sibling: Json, target: Json): boolean {
  return isJsonArray(sibling) && isJsonArray(target) && sibling.some((v) => !target.some((t) => deepEqual(v, t)));
}

function typeSet(value: Json | undefined): readonly Json[] {
  return isJsonArray(value) ? value : value === undefined ? [] : [value];
}

function retypes(sibling: Json, target: Json | undefined): boolean {
  const allowed = typeSet(target);
  return allowed.length > 0 && typeSet(sibling).some((type) => !allowed.includes(type));
}

/** The ME-004 template a sibling keyword breaks against the target's keyword, if any. */
function loosening(key: string, value: Json, expected: Json | undefined): string | undefined {
  if (key === 'type') return retypes(value, expected) ? 'type-change' : undefined;
  if (expected === undefined) return undefined;
  const loosens = key === 'enum' ? enumLoosens(value, expected) : boundLoosens(key, value, expected);
  return loosens ? 'loosens' : undefined;
}

function pairFindings(tree: Tree, file: string, pair: Pair): Finding[] {
  return Object.entries(pair.sibling).flatMap(([key, value]) => {
    const expected = getProp(pair.target, key);
    const template = loosening(key, value, expected);
    if (template === undefined) return [];
    const pointer = childPointer(pair.pointer, key);
    return [treeFinding(tree, 'ME-004', { template, file, pointer, actual: value, ...optional('expected', expected) })];
  });
}

/** Each sibling property that narrows a target property (not a reference) of a pair, and theirs, at any depth. */
function nestedPairs(pair: Pair): Pair[] {
  const properties = getObject(pair.sibling, 'properties') ?? {};
  const targetProperties = getObject(pair.target, 'properties') ?? {};
  return Object.entries(properties).flatMap(([name, sibling]) => {
    const own = getProp(targetProperties, name);
    if (!isJsonObject(sibling) || !isJsonObject(own) || getProp(own, '$ref') !== undefined) return [];
    const child = { pointer: childPointer(childPointer(pair.pointer, 'properties'), name), sibling, target: own };
    return [child, ...nestedPairs(child)];
  });
}

/** The sibling schema and its target, then each sibling property that narrows a target property. */
function pairs(projection: Projection): Pair[] {
  const top: Pair = { pointer: projection.node.pointer, sibling: projection.node.value, target: projection.target };
  return [top, ...nestedPairs(top)];
}

function isOpen(target: JsonObject): boolean {
  return COMPOSED.some((key) => getProp(target, key) !== undefined && getProp(target, key) !== false);
}

function requiredFindings(tree: Tree, projection: Projection): Finding[] {
  const { node, target } = projection;
  const required = getProp(node.value, 'required');
  const properties = getObject(node.value, 'properties') ?? {};
  const defined = getObject(target, 'properties') ?? {};
  const at = (template: string, actual: string): Finding =>
    treeFinding(tree, 'ME-007', {
      template,
      file: node.file.path,
      pointer: childPointer(node.pointer, 'required'),
      actual,
    });
  return (isJsonArray(required) ? required.filter(isString) : []).flatMap((name) => {
    const own = getProp(properties, name);
    if (own === false) return [at('required-excluded', name)];
    const known = own !== undefined || getProp(defined, name) !== undefined || isOpen(target);
    return known ? [] : [at('required-undefined', name)];
  });
}

function addedFindings(tree: Tree, projection: Projection): Finding[] {
  const { node, target } = projection;
  if (isOpen(target)) return [];
  const closed = getProp(node.value, 'unevaluatedProperties') === false;
  const defined = getObject(target, 'properties') ?? {};
  return Object.entries(getObject(node.value, 'properties') ?? {}).flatMap(([name, value]) => {
    if (value === false || getProp(defined, name) !== undefined) return [];
    const embeds = isJsonObject(value) && getProp(value, '$ref') !== undefined;
    if (!closed && embeds) return [];
    const input: FindingInput = {
      template: closed ? 'unknown-field' : 'added-field',
      file: node.file.path,
      pointer: childPointer(childPointer(node.pointer, 'properties'), name),
    };
    return [treeFinding(tree, closed ? 'ME-011' : 'ME-010', input)];
  });
}

function falseFindings(tree: Tree, node: SchemaNode): Finding[] {
  if (getProp(node.value, '$ref') !== undefined) return [];
  return Object.entries(getObject(node.value, 'properties') ?? {}).flatMap(([name, value]) =>
    value === false
      ? [
          treeFinding(tree, 'ME-009', {
            template: 'false-outside',
            file: node.file.path,
            pointer: childPointer(childPointer(node.pointer, 'properties'), name),
          }),
        ]
      : [],
  );
}

function nodeFindings(tree: Tree, node: SchemaNode): Finding[] {
  const projection = projectionOf(tree, node);
  if (projection === undefined) return falseFindings(tree, node);
  return [
    ...pairs(projection).flatMap((pair) => pairFindings(tree, node.file.path, pair)),
    ...requiredFindings(tree, projection),
    ...targetRequiredFindings(tree, projection),
    ...addedFindings(tree, projection),
  ];
}

export const PROJECTIONS_STAGE: Stage = {
  id: 'projections',
  rules: ['ME-004', 'ME-007', 'ME-009', 'ME-010', 'ME-011'],
  needs: [],
  mandatory: true,
  run: (ctx) => ({ findings: treeSchemaNodes(ctx.tree).flatMap((node) => nodeFindings(ctx.tree, node)) }),
};
