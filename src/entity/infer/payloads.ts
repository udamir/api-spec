/**
 * Entity inference, step 1 (EMD §10.4, E-32 R1): find the JSON payload objects of a copy-based tree.
 *
 * Every request body and success response body with a JSON media type is flattened (references inlined, `allOf`
 * intersected) except references to shared enums, types, errors and exports, which stay references. In the flattened body
 * the walker finds payload objects: objects with properties at the body root, inside list envelopes, array items,
 * `anyOf`/`oneOf` branches, and objects nested in other payloads (embedded objects, EMD §3.4).
 */
import { codePointCompare, escapePointer, getAt, isPlainObject, parsePointer } from '../../util/canon.ts';
import { HTTP_METHODS } from '../../oas/tables.ts';
import { bundleTree } from '../../bundle/bundle.ts';
import { singularWord, words } from '../../layout/naming.ts';
import type { Tree } from '../../layout/tree.ts';
import type { RepoPath } from '../../store/store.ts';
import { flatten, type MergeIssue } from '../semantics/normalize.ts';

export type Obj = Record<string, unknown>;
export type PayloadRole = 'root' | 'member' | 'nested';

export interface Body {
  index: number;
  operationId: string;
  method: string;
  /** route as written (`GET /api/v1/core/symbols/{symbol_id}`) */
  route: string;
  opFile: RepoPath;
  /** repository folder of the operation file */
  folder: RepoPath;
  /** resource path: the literal path segments of the route after the layout's `stripPathPrefix` (`v1/core/symbols`) */
  resource: string;
  position: 'request' | 'response';
  /** `request` or `response-<status>` */
  slot: string;
  mediaType: string;
  /** pointer of the media type's schema inside the operation file */
  filePointer: string;
  /** flattened body schema (shared references kept as `#/components/schemas/<name>`) */
  schema: unknown;
  /** why the body is not analysed (non-JSON, shared response, unresolved cycle) */
  skipped?: string;
}

export interface Occurrence {
  id: number;
  body: number;
  /** pointer inside the flattened body schema */
  at: string;
  role: PayloadRole;
  /** singular name hint (property name, envelope member or folder segment) */
  hint: string;
  parent?: number;
  parentField?: string;
  schema: Obj;
}

export interface NonEntityNode { body: number; at: string; reason: 'envelope' | 'free-form' | 'combinator' }

export interface Discovery {
  bodies: Body[];
  occurrences: Occurrence[];
  /** envelope objects and other structural nodes that are kept as they are */
  structural: NonEntityNode[];
  issues: MergeIssue[];
  /** bundled document (allOf kept, views off) the bodies were taken from */
  doc: Obj;
  /** component name -> repository file, for references kept in bodies */
  componentFile: Map<string, RepoPath>;
  /** a component schema flattened the way bodies are (to match discriminator mapping targets to union branches) */
  flattenComponent(name: string): unknown;
}

const KEEP_CATEGORIES = new Set(['enum', 'type', 'error', 'exception', 'export']);
const META = /(count|total|page|limit|skip|offset|cursor|next|prev|size|more)$/i;
const isJson = (mt: string) => /^application\/(.+\+)?json$/i.test(mt) || mt === '*/*';

export function objectLike(s: unknown): boolean {
  return isPlainObject(s) && isPlainObject(s.properties) && Object.keys(s.properties).length > 0 && !('anyOf' in s) && !('oneOf' in s) && !('allOf' in s) && !('$ref' in s);
}

/** Container property of an envelope: an object payload, an array of them, or a combinator of them. */
function container(s: unknown): boolean {
  if (!isPlainObject(s)) return false;
  if (objectLike(s)) return true;
  if (s.type === 'array' || 'items' in s) return container(s.items);
  for (const k of ['anyOf', 'oneOf'] as const) if (Array.isArray(s[k])) return (s[k] as unknown[]).some(container);
  return false;
}
const scalar = (s: unknown) => isPlainObject(s) && ['integer', 'number', 'string', 'boolean'].includes(String(s.type));

/** A root object whose properties are payload containers plus scalar paging/count fields. */
export function isEnvelope(s: Obj): boolean {
  const props = Object.entries(s.properties as Obj);
  const cont = props.filter(([, v]) => container(v));
  const rest = props.filter(([, v]) => !container(v));
  if (!cont.length) return false;
  if (!rest.length) return cont.length === 1;
  return rest.every(([k, v]) => scalar(v) && META.test(k));
}

export function hintOf(name: string): string {
  const w = words(name);
  if (!w.length) return name;
  const last = singularWord(w[w.length - 1]!.toLowerCase());
  return [...w.slice(0, -1).map((x) => x.toLowerCase()), last].join('-');
}


/** Discover the payload objects of a copy-based tree. */
export interface DiscoverOptions {
  /** reference expansions allowed per body before it is left as it is (`too-large`): graphs like Stripe's expandable objects explode when flattened */
  maxExpansionsPerBody?: number;
}

class TooLarge extends Error {}

export async function discoverPayloads(tree: Tree, opts: DiscoverOptions = {}): Promise<Discovery> {
  const budget = opts.maxExpansionsPerBody ?? 20_000;
  let spent = 0;
  const r = await bundleTree(tree, { allof: 'keep', skipCheck: true, views: 'off' });
  if (!r.doc) throw new Error(`bundle blocked: ${r.findings.map((f) => f.rule).join(', ')}`);
  const doc = r.doc as Obj;
  const componentFile = new Map<string, RepoPath>();
  for (const [n, s] of tree.schemas) componentFile.set(n, s.file);
  const issues: MergeIssue[] = [];
  const resolve = (ref: string) => {
    if (++spent > budget) throw new TooLarge();
    const m = /^#\/components\/schemas\/([^/]+)$/.exec(ref);
    if (m && KEEP_CATEGORIES.has(tree.schemas.get(decodeURIComponent(m[1]!))?.category ?? '')) return undefined;
    try { return getAt(doc, parsePointer(ref.slice(1))); } catch { return undefined; }
  };
  const strip = tree.manifest.layout.stripPathPrefix ?? '';
  const resourceOf = (p: string) => (strip && p.startsWith(strip) ? p.slice(strip.length) : p).split('/').filter((x) => x && !x.startsWith('{')).join('/');
  const bodies: Body[] = [];
  const occurrences: Occurrence[] = [];
  const structural: NonEntityNode[] = [];
  const paths = isPlainObject(doc.paths) ? doc.paths : {};
  for (const p of Object.keys(paths).sort(codePointCompare)) {
    const item = paths[p];
    if (!isPlainObject(item)) continue;
    for (const m of HTTP_METHODS) {
      const op = item[m];
      if (!isPlainObject(op) || typeof op.operationId !== 'string') continue;
      const operationId = op.operationId;
      const opFile = tree.operations.get(operationId)?.file;
      if (!opFile) continue;
      const opValue = tree.file(opFile)!.value;
      const folder = opFile.slice(0, opFile.lastIndexOf('/'));
      const add = (position: Body['position'], slot: string, content: unknown, base: string) => {
        if (!isPlainObject(content)) return;
        for (const mt of Object.keys(content).sort(codePointCompare)) {
          const media = content[mt];
          if (!isPlainObject(media) || media.schema === undefined) continue;
          const filePointer = `${base}/content/${escapePointer(mt)}/schema`;
          let inFile: unknown;
          try { inFile = getAt(opValue, parsePointer(filePointer)); } catch { inFile = undefined; }
          const b: Body = { index: bodies.length, operationId, method: m, route: `${m.toUpperCase()} ${p}`, opFile, folder, resource: resourceOf(p), position, slot, mediaType: mt, filePointer, schema: undefined };
          if (!isJson(mt)) b.skipped = 'non-json';
          else if (inFile === undefined) b.skipped = 'not-in-operation-file';
          else {
            spent = 0;
            try {
              b.schema = flatten(media.schema, { resolve }, issues);
              if (JSON.stringify(b.schema).includes('"$ref":"#/components/schemas/') && hasLocalRef(b.schema, tree)) b.skipped = 'cycle';
            } catch (e) {
              if (!(e instanceof TooLarge)) throw e;
              b.schema = undefined;
              b.skipped = 'too-large';
            }
          }
          bodies.push(b);
          if (!b.skipped) walk(b, b.schema, '', 'root', hintOf(b.resource.split('/').pop() || 'root'), undefined, undefined, true);
        }
      };
      const rb = isPlainObject(op.requestBody) && typeof op.requestBody.$ref !== 'string' ? op.requestBody : undefined;
      if (rb) add('request', 'request', rb.content, '/requestBody');
      if (isPlainObject(op.responses)) {
        for (const st of Object.keys(op.responses).sort(codePointCompare)) {
          if (!/^[23]/.test(st)) continue;
          const resp = op.responses[st];
          if (isPlainObject(resp) && typeof resp.$ref !== 'string') add('response', `response-${st}`, resp.content, `/responses/${escapePointer(st)}`);
        }
      }
    }
  }

  function walk(b: Body, s: unknown, at: string, role: PayloadRole, hint: string, parent: number | undefined, parentField: string | undefined, root: boolean): void {
    if (!isPlainObject(s)) return;
    if (objectLike(s)) {
      if (root && isEnvelope(s)) {
        structural.push({ body: b.index, at, reason: 'envelope' });
        for (const [k, v] of Object.entries(s.properties as Obj)) if (container(v)) walk(b, v, `${at}/properties/${escapePointer(k)}`, 'member', hintOf(k), undefined, undefined, false);
        return;
      }
      const id = occurrences.length;
      occurrences.push({ id, body: b.index, at, role, hint, ...(parent !== undefined ? { parent, parentField } : {}), schema: s });
      for (const [k, v] of Object.entries(s.properties as Obj)) walk(b, v, `${at}/properties/${escapePointer(k)}`, 'nested', hintOf(k), id, k, false);
      return;
    }
    if (s.type === 'array' || 'items' in s) { walk(b, s.items, `${at}/items`, role, hint, parent, parentField, root); return; }
    for (const k of ['anyOf', 'oneOf'] as const) {
      if (Array.isArray(s[k])) {
        if (root || role !== 'nested' || parent === undefined) structural.push({ body: b.index, at, reason: 'combinator' });
        (s[k] as unknown[]).forEach((x, i) => walk(b, x, `${at}/${k}/${i}`, role, hint, parent, parentField, root));
      }
    }
  }
  const flattenComponent = (name: string) => { spent = -Infinity; return flatten({ $ref: `#/components/schemas/${name}` }, { resolve: (ref) => (ref === `#/components/schemas/${name}` ? getAt(doc, parsePointer(ref.slice(1))) : resolve(ref)) }, []); };
  return { bodies, occurrences, structural, issues, doc, componentFile, flattenComponent };
}

function hasLocalRef(v: unknown, tree: Tree): boolean {
  if (Array.isArray(v)) return v.some((x) => hasLocalRef(x, tree));
  if (!isPlainObject(v)) return false;
  if (typeof v.$ref === 'string') {
    const m = /^#\/components\/schemas\/([^/]+)$/.exec(v.$ref);
    if (m && !KEEP_CATEGORIES.has(tree.schemas.get(decodeURIComponent(m[1]!))?.category ?? '')) return true;
  }
  return Object.values(v).some((x) => hasLocalRef(x, tree));
}
