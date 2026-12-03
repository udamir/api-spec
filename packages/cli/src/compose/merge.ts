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
export function mapIssue(issue: MergeIssue): ComposeIssue | undefined {
  const mapped = Object.hasOwn(CATEGORY, issue.category) ? CATEGORY[issue.category] : undefined;
  if (mapped === undefined) return undefined;
  const template = CODE_TEMPLATES.get(issue.code) ?? mapped.template;
  const reason = optionalWord(issue.reason);
  const keyword = optionalWord(issue.keyword);
  return {
    ...mapped,
    template,
    code: issue.code,
    pointer: issuePointer(issue),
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

function mergeOnce(doc: JsonObject): MergedDocument {
  const { result, issues } = mergeWithIssues(doc, {
    mergeRefSibling: true,
    mergeCombinarySibling: true,
    keepSourceOrder: true,
  });
  const document: unknown = JSON.parse(JSON.stringify(result));
  /* v8 ignore next -- the merge of a JSON document is a JSON document */
  if (!isJson(document) || !isJsonObject(document)) throw new Error('allof-merge returned a non-object document');
  const mapped = new Map<string, ComposeIssue>();
  for (const issue of issues.map(mapIssue)) if (issue !== undefined) mapped.set(issueKey(issue), issue);
  const sorted = [...mapped.values()].sort(
    (a, b) => codePointCompare(a.pointer, b.pointer) || codePointCompare(issueKey(a), issueKey(b)),
  );
  return { document, issues: sorted };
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
