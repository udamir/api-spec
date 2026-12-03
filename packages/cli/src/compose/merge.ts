/**
 * The allof-merge 1.1.0 adapter (AD §14.2 step 7, §16.5): one whole-document merge with `$ref` siblings and
 * `oneOf`/`anyOf` siblings merged (projections and exclusions distributed into branches), issues taken from
 * `mergeWithIssues` (never the legacy callbacks) and mapped by category: a contradiction is BD-001, a part kept
 * unmerged, an unresolved reference, a limit or a malformed value is BD-003; removals and rewrites that keep the
 * schema equivalent are not reported. Discriminator hierarchies the merge flattens are listed for BD-002. The
 * annotations of a discriminated union of references stay on the union (`unions.ts`).
 */
import { mergeWithIssues, type MergeIssue } from 'allof-merge';
import {
  codePointCompare,
  formatPointer,
  getProp,
  isJson,
  isJsonArray,
  isJsonObject,
  parsePointer,
  sortCodePoint,
  type Json,
  type JsonObject,
} from '../util/index.ts';
import { boundedMerge, MERGE_OPTIONS, type PlacedIssue } from './bounded.ts';
import { holdUnionAnnotations, restoreUnionAnnotations } from './unions.ts';
import { componentName } from './walk.ts';

export interface ComposeIssue {
  readonly rule: 'BD-001' | 'BD-003';
  readonly template: string;
  /** The library's issue code (`unsatisfiable`, `conditional-kept`, ...) */
  readonly code: string;
  /** Pointer of the composition in the merged input document */
  readonly pointer: string;
  /** The library's reason (`type`, `enum`, `bounds`, ...) */
  readonly reason?: string;
  readonly keyword?: string;
  /** How many places below one composition the same issue was met at (more than one: `pointer` is the shortest) */
  readonly paths?: number;
}

export interface MergedDocument {
  readonly document: JsonObject;
  readonly issues: readonly ComposeIssue[];
}

const CATEGORY: Readonly<Record<string, Pick<ComposeIssue, 'rule' | 'template'> | undefined>> = {
  contradiction: { rule: 'BD-001', template: 'unsatisfiable' },
  kept: { rule: 'BD-003', template: 'kept' },
  unresolved: { rule: 'BD-003', template: 'unresolved' },
  limit: { rule: 'BD-003', template: 'limit' },
  input: { rule: 'BD-003', template: 'input' },
};

/** Codes whose template is more specific than their category's. */
const CODE_TEMPLATES: ReadonlyMap<string, string> = new Map([
  ['unsatisfiable-combinator', 'combinator'],
  ['broken-ref', 'unresolved'],
  ['ref-cycle', 'unresolved'],
]);

const WORD = /^[a-z][a-z0-9-]*$/;

/** A library-authored word, or `other` (template variables carry CLI-authored words only). */
function optionalWord(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  return WORD.test(value) ? value : 'other';
}

/** The input pointer of an issue: its source pointer when it is a JSON Pointer fragment, else its output path. */
export function issuePointer(issue: MergeIssue): string {
  const source = issue.sourcePointer;
  if (source?.startsWith('#') === true) {
    try {
      const segments = parsePointer(decodeURIComponent(source.slice(1)));
      if (segments !== undefined) return formatPointer(segments);
    } catch {
      /* falls back to the output path */
    }
  }
  return formatPointer(issue.path.map(String));
}

/** The BD issue a library issue stands for; `undefined` for equivalence-keeping removals and rewrites. */
export function mapIssue(issue: MergeIssue, pointer = issuePointer(issue)): ComposeIssue | undefined {
  const mapped = Object.hasOwn(CATEGORY, issue.category) ? CATEGORY[issue.category] : undefined;
  if (mapped === undefined) return undefined;
  const template = CODE_TEMPLATES.get(issue.code) ?? mapped.template;
  const reason = optionalWord(issue.reason);
  const keyword = optionalWord(issue.keyword);
  return {
    ...mapped,
    template,
    code: issue.code,
    pointer,
    ...(reason === undefined ? {} : { reason }),
    ...(keyword === undefined ? {} : { keyword }),
  };
}

function issueKey(issue: ComposeIssue): string {
  return JSON.stringify(issue);
}

/** Merges every `allOf`, `$ref` sibling and `oneOf`/`anyOf` sibling of an OpenAPI 3.1 document. */
export function mergeDocument(doc: JsonObject): MergedDocument {
  const held = holdUnionAnnotations(doc);
  if (held.held.size === 0) return mergeOnce(doc);
  const merged = mergeOnce(held.doc);
  const restored = restoreUnionAnnotations(merged.document, held.held);
  return restored === undefined ? mergeOnce(doc) : { ...merged, document: restored };
}

/**
 * Bounds of the whole-document merge. A document within them merges exactly as allof-merge merges it; one that reaches
 * a limit, reports more than `ISSUE_LIMIT` issues or overflows the stack expands its references along too many paths
 * (performance-001, -002) and is merged by the bounded merge instead (`bounded.ts`).
 */
export const WHOLE_MERGE_LIMITS = { expansionBudget: 200_000, maxDepth: 256 } as const;
export const ISSUE_LIMIT = 2_000;

class TooManyIssues extends Error {}

interface Attempt {
  readonly document: unknown;
  readonly issues: readonly PlacedIssue[];
}

/** allof-merge's whole-document merge within `WHOLE_MERGE_LIMITS`, or `undefined` when it is out of bounds. */
export function wholeMerge(doc: JsonObject, issueLimit = ISSUE_LIMIT): Attempt | undefined {
  let reported = 0;
  const count = (issue: MergeIssue): void => {
    if (mapIssue(issue) !== undefined && ++reported > issueLimit) throw new TooManyIssues();
  };
  try {
    const { result, issues } = mergeWithIssues(doc, { ...MERGE_OPTIONS, ...WHOLE_MERGE_LIMITS, onIssue: count });
    if (issues.some((issue) => issue.category === 'limit')) return undefined;
    return { document: result, issues: issues.map((issue) => ({ issue })) };
  } catch (error) {
    if (error instanceof TooManyIssues || error instanceof RangeError) return undefined;
    throw error;
  }
}

function mergeOnce(doc: JsonObject): MergedDocument {
  const attempt = wholeMerge(doc) ?? boundedMerge(doc);
  const document: unknown = JSON.parse(JSON.stringify(attempt.document));
  /* v8 ignore next -- the merge of a JSON document is a JSON document */
  if (!isJson(document) || !isJsonObject(document)) throw new Error('allof-merge returned a non-object document');
  const mapped = attempt.issues.flatMap(({ issue, pointer }) => mapIssue(issue, pointer ?? issuePointer(issue)) ?? []);
  return { document, issues: collapsed(mapped, doc) };
}

/** How many leading segments of a pointer exist in `doc`: the written place an expanded output path starts at. */
function writtenDepth(doc: JsonObject, segments: readonly string[]): number {
  let node: Json | undefined = doc;
  let depth = 0;
  for (const segment of segments) {
    node = isJsonArray(node) ? node[Number(segment)] : isJsonObject(node) ? getProp(node, segment) : undefined;
    if (node === undefined) break;
    depth++;
  }
  return depth;
}

function groupKey(issue: ComposeIssue, doc: JsonObject): string {
  /* v8 ignore next -- issue pointers are formatted pointers */
  const segments = parsePointer(issue.pointer) ?? [];
  const depth = writtenDepth(doc, segments);
  const tail = segments.slice(Math.max(depth, segments.length - 2));
  const { pointer: _pointer, paths: _paths, ...words } = issue;
  return JSON.stringify([words, segments.slice(0, depth), tail]);
}

function shortestFirst(a: ComposeIssue, b: ComposeIssue): number {
  return a.pointer.length - b.pointer.length || codePointCompare(a.pointer, b.pointer);
}

/**
 * Issues once per composition and place (performance-003): an issue met along many reference paths below one written
 * place (the same rule, code and words, and the same last two segments of the path below it) is reported once, at its
 * shortest pointer, with the number of paths.
 */
export function collapsed(issues: readonly ComposeIssue[], doc: JsonObject): ComposeIssue[] {
  const groups = new Map<string, ComposeIssue[]>();
  for (const issue of issues) {
    const key = groupKey(issue, doc);
    const group = groups.get(key);
    if (group === undefined) groups.set(key, [issue]);
    else group.push(issue);
  }
  const out = [...groups.values()].flatMap((group) => {
    const [first] = [...group].sort(shortestFirst);
    const paths = new Set(group.map((issue) => issue.pointer)).size;
    /* v8 ignore next -- a group has at least one issue */
    if (first === undefined) return [];
    return [paths > 1 ? { ...first, paths } : first];
  });
  return out.sort((a, b) => codePointCompare(a.pointer, b.pointer) || codePointCompare(issueKey(a), issueKey(b)));
}

/** A discriminator hierarchy: the parent component and the components extending it. */
export interface Hierarchy {
  readonly parent: string;
  readonly children: readonly string[];
}

function schemasOf(doc: JsonObject): JsonObject {
  const components = getProp(doc, 'components');
  const schemas = isJsonObject(components) ? getProp(components, 'schemas') : undefined;
  return isJsonObject(schemas) ? schemas : {};
}

function extendsParent(child: Json | undefined, parent: string): boolean {
  const allOf = isJsonObject(child) ? getProp(child, 'allOf') : undefined;
  return (
    isJsonArray(allOf) &&
    allOf.some((member) => isJsonObject(member) && componentName(getProp(member, '$ref')) === parent)
  );
}

/** Discriminator hierarchies (BD-002): a component with a discriminator that other components extend with `allOf`. */
export function flattenedHierarchies(doc: JsonObject): Hierarchy[] {
  const schemas = schemasOf(doc);
  return sortCodePoint(Object.keys(schemas)).flatMap((parent) => {
    const schema = getProp(schemas, parent);
    const discriminator = isJsonObject(schema) ? getProp(schema, 'discriminator') : undefined;
    if (!isJsonObject(schema) || !isJsonObject(discriminator)) return [];
    const children = sortCodePoint(
      Object.keys(schemas).filter((name) => extendsParent(getProp(schemas, name), parent)),
    );
    return children.length === 0 ? [] : [{ parent, children }];
  });
}
