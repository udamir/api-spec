/**
 * Hoisting of marked inline schemas (AD §5.6, §14.2 step 3): every inline schema with `x-aspec-schema: <Name>` becomes
 * a component and its place a reference to it. Names: `<Name>` when one file has the marker and all its nodes are
 * identical; `<Op><Name>` per file when several files have it (isolated copies; `<Op>` is the file name in PascalCase,
 * the `operationId` for an endpoint); inside one file differing nodes get `<Op><Name>`, `<Op><Name>2`, … and are
 * reported (BD-006). Nested marked schemas are hoisted first, so a hoisted component references its inner ones.
 */
import { componentReference, mapSchemas } from '../compose/index.ts';
import type { OriginIndex } from '../assemble/index.ts';
import { pascalCase, type Tree } from '../layout/index.ts';
import {
  getOr,
  canonicalJson,
  childPointer,
  codePointCompare,
  getProp,
  isJsonObject,
  isString,
  objectFromEntries,
  sortCodePoint,
  type Json,
  type JsonObject,
} from '../util/index.ts';

export const SCHEMA_MARKER = 'x-aspec-schema';

/** One file whose nodes with one marker differ. */
export interface MarkerVariants {
  readonly file: string;
  readonly marker: string;
  /** Pointer of the first node in the assembled document */
  readonly pointer: string;
  readonly names: readonly string[];
}

export interface Hoisted {
  readonly document: JsonObject;
  /** Component pointer → the assembled pointer of the node it was hoisted from */
  readonly relocations: ReadonlyMap<string, string>;
  readonly variants: readonly MarkerVariants[];
}

interface Marked {
  readonly pointer: string;
  readonly marker: string;
  readonly file: string;
  readonly key: string;
}

const COMPONENT = /^\/components\/schemas\/[^/]+$/;

function collect(document: JsonObject, origins: OriginIndex): Marked[] {
  const found: Marked[] = [];
  mapSchemas(document, (node, site) => {
    const marker = getProp(node, SCHEMA_MARKER);
    if (isString(marker) && !COMPONENT.test(site.pointer))
      found.push({
        pointer: site.pointer,
        marker,
        file: origins.lookup(site.pointer)?.file ?? '',
        key: canonicalJson(node),
      });
    return node;
  });
  return found.sort((a, b) => codePointCompare(a.pointer, b.pointer));
}

interface Naming {
  readonly tree: Tree;
  readonly taken: Set<string>;
  readonly names: Map<string, string>;
  readonly variants: MarkerVariants[];
}

function claim(naming: Naming, wanted: string): string {
  let candidate = wanted;
  for (let n = 2; naming.taken.has(candidate); n++) candidate = `${wanted}${n}`;
  naming.taken.add(candidate);
  return candidate;
}

/** `<Op>`: the file name in PascalCase (the `operationId` of an endpoint). */
function operationPrefix(tree: Tree, file: string): string {
  return pascalCase(tree.files.get(file)?.name ?? file);
}

/** Names the nodes of one marker in one file; `prefix` is `''` for the single-file, single-variant case. */
function nameFile(naming: Naming, nodes: readonly Marked[], prefixed: boolean): void {
  const [first] = nodes;
  /* v8 ignore next -- groups are never empty */
  if (first === undefined) return;
  const keys = [...new Set(nodes.map((node) => node.key))];
  const op = prefixed || keys.length > 1 ? operationPrefix(naming.tree, first.file) : '';
  const byKey = new Map(
    keys.map((key, index) => [key, claim(naming, `${op}${first.marker}${index === 0 ? '' : index + 1}`)]),
  );
  for (const node of nodes) naming.names.set(node.pointer, getOr(byKey, node.key, first.marker));
  if (keys.length > 1)
    naming.variants.push({
      file: first.file,
      marker: first.marker,
      pointer: first.pointer,
      names: [...byKey.values()],
    });
}

function nameAll(tree: Tree, marked: readonly Marked[], taken: ReadonlySet<string>): Naming {
  const naming: Naming = { tree, taken: new Set(taken), names: new Map(), variants: [] };
  const markers = sortCodePoint(new Set(marked.map((node) => node.marker)));
  for (const marker of markers) {
    const nodes = marked.filter((node) => node.marker === marker);
    const files = sortCodePoint(new Set(nodes.map((node) => node.file)));
    for (const file of files)
      nameFile(
        naming,
        nodes.filter((node) => node.file === file),
        files.length > 1,
      );
  }
  return naming;
}

function withComponents(document: JsonObject, hoisted: ReadonlyMap<string, Json>): JsonObject {
  const components = getProp(document, 'components');
  const own = isJsonObject(components) ? components : {};
  const schemas = getProp(own, 'schemas');
  const merged = { ...(isJsonObject(schemas) ? schemas : {}), ...objectFromEntries([...hoisted]) };
  return { ...document, components: { ...own, schemas: merged } };
}

/** Hoists every marked inline schema of an assembled document into `components/schemas`. */
export function hoistMarkers(input: {
  readonly document: JsonObject;
  readonly origins: OriginIndex;
  readonly tree: Tree;
  readonly taken: ReadonlySet<string>;
}): Hoisted {
  const naming = nameAll(input.tree, collect(input.document, input.origins), input.taken);
  const hoisted = new Map<string, Json>();
  const relocations = new Map<string, string>();
  const replaced = mapSchemas(input.document, (node, site) => {
    const name = naming.names.get(site.pointer);
    if (name === undefined) return node;
    if (!hoisted.has(name)) {
      hoisted.set(name, node);
      relocations.set(childPointer('/components/schemas', name), site.pointer);
    }
    return { $ref: componentReference(name) };
  });
  const document = hoisted.size === 0 ? replaced : withComponents(replaced, hoisted);
  return { document, relocations, variants: naming.variants };
}
