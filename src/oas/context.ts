import { canonicalJson, codePointCompare, isPlainObject, sha256 } from '../util/canon.ts';
import { CHILDREN, PARAM_IN_RANK, PRIORITY, TEXT_KEYS } from './tables.ts';

/** Merge/ordering node kinds (DD §6.2.2). */
export type NodeKind = 'map' | 'ordered-map' | 'keyed-array' | 'set' | 'protected-sequence' | 'text' | 'scalar' | 'opaque';

/** Root context for a tree file kind. */
export function rootContextForKind(kind: string): string {
  switch (kind) {
    case 'root': return 'OpenAPI';
    case 'operation': return 'Operation';
    case 'security-scheme': return 'SecurityScheme';
    case 'local-example': return 'Example';
    case 'operation-examples': return 'map<map<Example>>';
    case 'shared-examples': return 'map<Example>';
    case 'local-schema': case 'shared-enum': case 'shared-type': case 'shared-error': case 'shared-exception': case 'export': return 'Schema';
    case 'entity': case 'entity-view': case 'entity-fragment': return 'Schema';
    case 'entity-examples': return 'Opaque';
    default: return 'Opaque';
  }
}

function inner(ctx: string): string | undefined {
  const m = /^(?:map|list)<(.+)>$/.exec(ctx);
  return m ? m[1] : undefined;
}

/** Context of a child node. `value` is the child's value (used to detect Reference Objects). */
export function childContext(ctx: string, key: string | number, value?: unknown): string {
  let c: string;
  if (ctx === 'Opaque') return 'Opaque';
  if (typeof key === 'string' && key.startsWith('x-') && !ctx.startsWith('list<')) {
    if (key === 'x-aspec-paths') c = 'map<PathItem>';
    else if (key === 'x-aspec-examples') c = 'XExamples';
    else return 'Opaque';
  } else if (ctx.startsWith('map<') || ctx.startsWith('list<')) {
    c = inner(ctx)!;
  } else {
    const table = Object.hasOwn(CHILDREN, ctx) ? CHILDREN[ctx] : undefined;
    if (!table) return 'Opaque';
    // E-01 fix: own-property lookup, so keys such as `constructor` or `__proto__` never resolve to Object.prototype members
    const own = (k: string) => (Object.hasOwn(table, k) ? table[k] : undefined);
    c = own(key as string) ?? own('*') ?? leafContext(ctx, String(key));
  }
  if (c !== 'Schema' && c !== 'Opaque' && isPlainObject(value) && typeof value.$ref === 'string' && !c.startsWith('map<') && !c.startsWith('list<')) {
    return 'Reference';
  }
  return c;
}

function leafContext(ctx: string, key: string): string {
  if (TEXT_KEYS.has(key)) return 'Text';
  if (ctx === 'Schema') {
    if (key === 'required' || key === 'type') return 'Set';
    if (key === 'enum') return 'Enum';
    if (key === 'examples') return 'SchemaExamples';
    if (key === 'default' || key === 'const' || key === 'example') return 'Opaque';
    if (key === '$ref' || key === 'format' || key === 'pattern' || /^(min|max|exclusive|multiple|unique|content|read|write|deprecated|nullable|\$)/.test(key)) return 'Scalar';
    if (key === 'dependentRequired') return 'map<Set>';
    return 'Opaque';
  }
  if (ctx === 'Operation' && key === 'tags') return 'OpTags';
  if (ctx === 'SecurityRequirement') return 'Set';
  if (ctx === 'ServerVariable' && key === 'enum') return 'Enum';
  if (ctx === 'OAuthFlow' && key === 'scopes') return 'map<Text>';
  if (ctx === 'Discriminator' && key === 'mapping') return 'map<Scalar>';
  if ((ctx === 'MediaType' || ctx === 'Parameter' || ctx === 'Header') && key === 'example') return 'Opaque';
  if (ctx === 'Example' && key === 'value') return 'Opaque';
  if (ctx === 'Link' && (key === 'parameters' || key === 'requestBody')) return 'Opaque';
  return 'Scalar';
}

/** Node kind of a child node in its context. */
export function nodeKind(parentCtx: string, key: string | number, childCtx: string, value: unknown): NodeKind {
  if (childCtx === 'Opaque') return 'opaque';
  if (Array.isArray(value)) {
    switch (childCtx) {
      case 'Set': return 'set';
      case 'Enum': case 'OpTags': case 'SchemaExamples': case 'XExamples': return 'protected-sequence';
      case 'list<Parameter>': return 'keyed-array';
      case 'list<Server>': case 'list<Tag>': case 'list<SecurityRequirement>': case 'list<Schema>': return 'protected-sequence';
      default: return 'opaque';
    }
  }
  if (isPlainObject(value)) {
    if (parentCtx === 'Schema' && key === 'properties') return 'ordered-map';
    if (childCtx === 'Scalar' || childCtx === 'Text' || childCtx === 'Set' || childCtx === 'Enum') return 'opaque';
    return 'map';
  }
  if (childCtx === 'Text' && typeof value === 'string') return 'text';
  return 'scalar';
}

/** Identity of an array element (DD Appendix A). */
export function elementId(arrayCtx: string, element: unknown, index: number): string {
  switch (arrayCtx) {
    case 'list<Parameter>':
      if (isPlainObject(element) && typeof element.$ref === 'string') return `ref:${element.$ref}`;
      if (isPlainObject(element)) return `${String(element.in)}:${String(element.name)}`;
      return `i:${index}`;
    case 'Enum': case 'Set': case 'OpTags': case 'XExamples':
      return `v:${canonicalJson(element)}`;
    case 'list<Schema>':
      if (isPlainObject(element) && typeof element.$ref === 'string') return `ref:${element.$ref}`;
      return `h:${sha256(canonicalJson(element)).slice(0, 8)}`;
    case 'list<Server>':
      return isPlainObject(element) ? `url:${String(element.url)}` : `i:${index}`;
    case 'list<Tag>':
      return isPlainObject(element) ? `name:${String(element.name)}` : `v:${canonicalJson(element)}`;
    case 'list<SecurityRequirement>':
      return isPlainObject(element) ? (Object.keys(element).length === 0 ? '∅' : Object.keys(element).sort(codePointCompare).join('+')) : `i:${index}`;
    default:
      return `i:${index}`;
  }
}

// ---- identity paths (DD §6.2.3) ----
export function escapeKey(k: string): string {
  return k.replace(/~/g, '~0').replace(/\//g, '~1').replace(/\[/g, '~2').replace(/\]/g, '~3');
}
export function escapeId(id: string): string {
  return id.replace(/~/g, '~0').replace(/\//g, '~1').replace(/\]/g, '~3');
}
export function joinKey(path: string, key: string): string {
  return path === '' ? escapeKey(key) : `${path}/${escapeKey(key)}`;
}
/** Array element: appended to the array's own key segment. */
export function joinElement(arrayPath: string, id: string): string {
  return `${arrayPath}[${escapeId(id)}]`;
}

// ---- ordering ----
function statusRank(k: string): [number, string] {
  if (/^\d{3}$/.test(k)) return [0, k];
  if (/^[1-5]XX$/.test(k)) return [1, k];
  if (k === 'default') return [2, k];
  if (k.startsWith('x-')) return [4, k];
  return [3, k];
}

export function compareKeys(ctx: string, a: string, b: string): number {
  if (ctx === 'Responses') {
    const [ra, ka] = statusRank(a);
    const [rb, kb] = statusRank(b);
    return ra !== rb ? ra - rb : codePointCompare(ka, kb);
  }
  const pri = PRIORITY[ctx];
  const xa = a.startsWith('x-');
  const xb = b.startsWith('x-');
  if (pri) {
    const ia = pri.indexOf(a);
    const ib = pri.indexOf(b);
    const ra = ia >= 0 ? 0 : xa ? 2 : 1;
    const rb = ib >= 0 ? 0 : xb ? 2 : 1;
    if (ra !== rb) return ra - rb;
    if (ra === 0) return ia - ib;
    return codePointCompare(a, b);
  }
  // named maps: code point; extensions last
  if (xa !== xb) return xa ? 1 : -1;
  return codePointCompare(a, b);
}

export function compareSetValues(ctx: string, key: string | number, a: unknown, b: unknown): number {
  if (key === 'type') {
    if (a === 'null' && b !== 'null') return 1;
    if (b === 'null' && a !== 'null') return -1;
  }
  return codePointCompare(canonicalJson(a), canonicalJson(b));
}

export function compareParameters(a: unknown, b: unknown): number | undefined {
  if (!isPlainObject(a) || !isPlainObject(b) || a.$ref !== undefined || b.$ref !== undefined) return undefined;
  const rank = (x: unknown) => (Object.hasOwn(PARAM_IN_RANK, String(x)) ? PARAM_IN_RANK[String(x)] : undefined);
  const ra = rank(a.in);
  const rb = rank(b.in);
  if (ra === undefined || rb === undefined) return undefined;
  return ra !== rb ? ra - rb : codePointCompare(String(a.name), String(b.name));
}

// ---- status classification (HLD §2.3, decisions 20, 42) ----
export function classifyStatus(statuses: string[]): Map<string, 'success' | 'error'> {
  const out = new Map<string, 'success' | 'error'>();
  const isSuccess = (s: string) => /^[123](\d\d|XX)$/.test(s);
  const isError = (s: string) => /^[45](\d\d|XX)$/.test(s);
  const hasSuccess = statuses.some((s) => /^[23](\d\d|XX)$/.test(s));
  for (const s of statuses) {
    if (s.startsWith('x-')) continue;
    if (isError(s)) out.set(s, 'error');
    else if (s === 'default') out.set(s, hasSuccess ? 'error' : 'success');
    else if (isSuccess(s)) out.set(s, 'success');
    else out.set(s, 'success');
  }
  return out;
}

/** Context of an array element. Only `list<T>` arrays have typed elements; all other array elements are opaque values. */
export function elementContext(arrayCtx: string, index: number, el: unknown): string {
  return arrayCtx.startsWith('list<') ? childContext(arrayCtx, index, el) : 'Opaque';
}

/** Walk every node of a value with its context. Callback returns false to stop descending. */
export function walkWithContext(
  value: unknown,
  ctx: string,
  visit: (node: unknown, ctx: string, path: (string | number)[], kind: NodeKind | 'root') => boolean | void,
  path: (string | number)[] = [],
  kind: NodeKind | 'root' = 'root',
): void {
  if (visit(value, ctx, path, kind) === false) return;
  if (ctx === 'Opaque') return;
  if (Array.isArray(value)) {
    value.forEach((el, i) => {
      const c = elementContext(ctx, i, el);
      walkWithContext(el, c, visit, [...path, i], nodeKind(ctx, i, c, el));
    });
  } else if (isPlainObject(value)) {
    for (const [k, v] of Object.entries(value)) {
      const c = childContext(ctx, k, v);
      walkWithContext(v, c, visit, [...path, k], nodeKind(ctx, k, c, v));
    }
  }
}
