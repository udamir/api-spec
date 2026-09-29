import { merge } from 'allof-merge';
import { canonicalJson, codePointCompare, deepEqual, getAt, isPlainObject, parsePointer, pointerOf, escapePointer } from '../util/canon.ts';
import { walkWithContext } from '../oas/context.ts';
import { OriginIndex, type NodeOrigin } from '../assemble/assemble.ts';
import { LAST_WINS_ANNOTATIONS, LIBRARY_RULE_KEYWORDS, UNSUPPORTED_IN_MEMBERS, mapLibraryMessage, type ComposeErrorKind } from './errors.ts';

/** allof-merge adapter (DD §6.7, proposal P-3). */
export interface ComposeError { kind: ComposeErrorKind; pointer: string; members: NodeOrigin[]; detail: unknown }
export interface ComposeResult {
  value: Record<string, unknown>;
  errors: ComposeError[];
  /** BD-002: discriminator hierarchies flattened by the merge (component names) */
  flattenedHierarchies: { parent: string; children: string[] }[];
  /** extended with the allOf-member and ref-sibling roles */
  origins: OriginIndex;
}
export interface ComposeProfile { mergeRefSibling: boolean; mergeCombinarySibling: boolean }
export const DEFAULT_PROFILE: ComposeProfile = { mergeRefSibling: true, mergeCombinarySibling: true };

type Role = NodeOrigin['role'];
/** One schema contributing to a merge: its value, where it lives in the input document, and the origin role it gives. */
interface Member { value: unknown; docPtr: string; role: Role }

const COMBINATORS = ['oneOf', 'anyOf'] as const;
const NAMED_SCHEMA_MAPS = new Set(['properties', 'patternProperties', '$defs', 'dependentSchemas']);
const SCHEMA_VALUED = new Set(['items', 'additionalProperties', 'not', 'contains', 'propertyNames', 'if', 'then', 'else', 'unevaluatedItems', 'unevaluatedProperties', 'contentSchema']);

const join = (p: string, k: string | number) => `${p}/${escapePointer(k)}`;

function combinarySiblings(v: Record<string, unknown>, comb: string): Record<string, unknown> | undefined {
  const rest: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v)) if (k !== comb && k !== 'discriminator') rest[k] = x;
  return Object.keys(rest).length ? rest : undefined;
}

export function compose(doc: Record<string, unknown>, origins: OriginIndex, profile: ComposeProfile = DEFAULT_PROFILE): ComposeResult {
  const errors: ComposeError[] = [];
  const deref = (ref: string): { value: unknown; ptr: string } | undefined => {
    if (!ref.startsWith('#/')) return undefined;
    const ptr = ref.slice(1);
    const value = getAt(doc, parsePointer(ptr));
    return value === undefined ? undefined : { value, ptr };
  };

  /** Flatten a member the way allof-merge's normalize step does: allOf items first, then siblings; `$ref` resolved. */
  const expand = (m: Member, chain: Set<string> = new Set()): Member[] => {
    const v = m.value;
    if (!isPlainObject(v)) return [m];
    if (Array.isArray(v.allOf)) {
      const out: Member[] = [];
      (v.allOf as unknown[]).forEach((item, i) => out.push(...expandItem({ value: item, docPtr: join(m.docPtr, 'allOf') + `/${i}`, role: 'allOf-member' }, chain)));
      const { allOf: _a, ...rest } = v;
      void _a;
      if (Object.keys(rest).length) out.push(...expand({ value: rest, docPtr: m.docPtr, role: m.role }, chain));
      return out;
    }
    if (profile.mergeRefSibling && typeof v.$ref === 'string' && Object.keys(v).length > 1) {
      const { $ref, ...rest } = v;
      return [...expandItem({ value: { $ref }, docPtr: m.docPtr, role: 'allOf-member' }, chain), { value: rest, docPtr: m.docPtr, role: 'ref-sibling' }];
    }
    return [m];
  };
  const expandItem = (m: Member, chain: Set<string>): Member[] => {
    const v = m.value;
    if (isPlainObject(v) && typeof v.$ref === 'string' && Object.keys(v).length === 1) {
      if (chain.has(v.$ref)) return [m]; // cycle point keeps its $ref
      const t = deref(v.$ref);
      if (!t) return [m];
      return expand({ value: t.value, docPtr: t.ptr, role: m.role === 'definition' ? 'allOf-member' : m.role }, new Set([...chain, v.$ref]));
    }
    return expand(m, chain);
  };

  const originOf = (m: Member, sub = ''): NodeOrigin | undefined => {
    const o = origins.lookup(m.docPtr + sub);
    return o ? { ...o, role: o.role === 'definition' ? m.role : o.role } : undefined;
  };
  const originsOf = (ms: Member[], sub: (m: Member) => string = () => ''): NodeOrigin[] => ms.map((m) => originOf(m, sub(m))).filter((o): o is NodeOrigin => !!o);

  // ---- pre-merge analysis: contradictions the library misses or swallows, and constructs it cannot merge ----
  const report = (kind: ComposeErrorKind, pointer: string, members: Member[], detail: Record<string, unknown>, sub: (m: Member) => string = () => '') => {
    if (errors.some((e) => e.kind === kind && e.pointer === pointer && canonicalJson(e.detail) === canonicalJson(detail))) return;
    errors.push({ kind, pointer, members: originsOf(members, sub), detail });
  };
  const analyze = (members: Member[], ptr: string, depth = 0) => {
    const objs = members.filter((m) => isPlainObject(m.value)) as (Member & { value: Record<string, unknown> })[];
    if (objs.length < 2 || depth > 32) return;
    const having = (k: string) => objs.filter((m) => k in m.value);
    // type
    const typed = having('type');
    if (typed.length > 1) {
      let acc: Set<string> | undefined;
      for (const m of typed) {
        const t = new Set((Array.isArray(m.value.type) ? m.value.type : [m.value.type]).map(String));
        if (!acc) { acc = t; continue; }
        const next = new Set<string>();
        for (const x of acc) {
          if (t.has(x)) next.add(x);
          else if (x === 'integer' && t.has('number')) next.add('integer');
          else if (x === 'number' && t.has('integer')) next.add('integer');
        }
        acc = next;
      }
      if (acc && acc.size === 0) report('conflict', ptr, typed, { keyword: 'type', values: typed.map((m) => m.value.type) }, () => '/type');
    }
    // enum / const
    const en = having('enum');
    if (en.length > 1) {
      let acc = new Set((en[0]!.value.enum as unknown[]).map((x) => canonicalJson(x)));
      for (const m of en.slice(1)) { const s = new Set((m.value.enum as unknown[]).map((x) => canonicalJson(x))); acc = new Set([...acc].filter((x) => s.has(x))); }
      if (acc.size === 0) report('conflict', ptr, en, { keyword: 'enum', values: en.map((m) => m.value.enum) }, () => '/enum');
    }
    const cs = having('const');
    if (cs.length > 1 && cs.some((m) => !deepEqual(m.value.const, cs[0]!.value.const))) report('conflict', ptr, cs, { keyword: 'const', values: cs.map((m) => m.value.const) }, () => '/const');
    if (cs.length && en.length) {
      const c = cs[0]!.value.const;
      if (en.some((m) => !(m.value.enum as unknown[]).some((x) => deepEqual(x, c)))) report('conflict', ptr, [...cs, ...en], { keyword: 'const', values: [c], enum: en.map((m) => m.value.enum) });
    }
    // bounds
    const bound = (lo: string, hi: string, xlo?: string, xhi?: string) => {
      let low = -Infinity; let lowX = false; let high = Infinity; let highX = false;
      const lows: Member[] = []; const highs: Member[] = [];
      for (const m of objs) {
        const v = m.value;
        if (typeof v[lo] === 'number' && (v[lo] as number) >= low) { if ((v[lo] as number) > low) lowX = false; low = v[lo] as number; lows.push(m); }
        if (xlo && typeof v[xlo] === 'number' && (v[xlo] as number) >= low) { low = v[xlo] as number; lowX = true; lows.push(m); }
        if (typeof v[hi] === 'number' && (v[hi] as number) <= high) { if ((v[hi] as number) < high) highX = false; high = v[hi] as number; highs.push(m); }
        if (xhi && typeof v[xhi] === 'number' && (v[xhi] as number) <= high) { high = v[xhi] as number; highX = true; highs.push(m); }
      }
      const subOf = (m: Member) => { const v = m.value as Record<string, unknown>; const k = [lo, xlo, hi, xhi].find((x) => x && typeof v[x] === 'number'); return k ? `/${k}` : ''; };
      if (low > high || (low === high && (lowX || highX))) report('conflict', ptr, [...new Set([...lows, ...highs])], { keyword: `${lo}/${hi}`, low, high }, subOf);
    };
    bound('minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum');
    bound('minLength', 'maxLength');
    bound('minItems', 'maxItems');
    bound('minProperties', 'maxProperties');
    // constructs the pinned library merges with "last wins" or not at all
    for (const k of UNSUPPORTED_IN_MEMBERS) {
      const h = having(k);
      if (h.length) report('unsupported', ptr, h, { keyword: k, reason: 'merged by the catch-all last-wins rule; the merged schema would validate differently' }, () => `/${k}`);
    }
    const pi = having('prefixItems');
    if (pi.length && (pi.length > 1 || having('items').length)) report('unsupported', ptr, [...pi, ...having('items')], { keyword: 'prefixItems', reason: 'the library merges items with draft-06 tuple rules and prefixItems with last-wins' });
    const fm = having('format');
    if (fm.length > 1 && fm.some((m) => m.value.format !== fm[0]!.value.format)) report('unsupported', ptr, fm, { keyword: 'format', values: fm.map((m) => m.value.format) }, () => '/format');
    const keys = new Set(objs.flatMap((m) => Object.keys(m.value)));
    for (const k of keys) {
      if (LIBRARY_RULE_KEYWORDS.has(k) || LAST_WINS_ANNOTATIONS.has(k) || UNSUPPORTED_IN_MEMBERS.has(k) || k === 'prefixItems' || k === '$ref' || k.startsWith('x-')) continue;
      const h = having(k);
      if (h.length > 1 && h.some((m) => !deepEqual(m.value[k], h[0]!.value[k]))) report('unsupported', ptr, h, { keyword: k, reason: 'no merge rule in the pinned library; last value wins' }, () => `/${k}`);
    }
    // nested: same property in several members, items, additionalProperties
    const propNames = new Set(objs.flatMap((m) => (isPlainObject(m.value.properties) ? Object.keys(m.value.properties) : [])));
    for (const name of propNames) {
      const ms = objs.filter((m) => isPlainObject(m.value.properties) && name in (m.value.properties as object));
      if (ms.length > 1) analyze(ms.flatMap((m) => expandItem({ value: (m.value.properties as Record<string, unknown>)[name], docPtr: join(join(m.docPtr, 'properties'), name), role: m.role }, new Set())), join(join(ptr, 'properties'), name), depth + 1);
    }
    for (const k of ['items', 'additionalProperties']) {
      const ms = objs.filter((m) => isPlainObject(m.value[k]));
      if (ms.length > 1) analyze(ms.flatMap((m) => expandItem({ value: m.value[k], docPtr: join(m.docPtr, k), role: m.role }, new Set())), join(ptr, k), depth + 1);
    }
  };

  const sites: { ptr: string; node: Record<string, unknown>; kind: 'allOf' | 'ref-sibling' | 'combinary' }[] = [];
  walkWithContext(doc, 'OpenAPI', (node, ctx, path) => {
    if (ctx !== 'Schema' || !isPlainObject(node)) return;
    const ptr = pointerOf(path);
    if (Array.isArray(node.allOf)) sites.push({ ptr, node, kind: 'allOf' });
    else if (profile.mergeRefSibling && typeof node.$ref === 'string' && Object.keys(node).length > 1) sites.push({ ptr, node, kind: 'ref-sibling' });
    else if (profile.mergeCombinarySibling && COMBINATORS.some((c) => Array.isArray(node[c]) && combinarySiblings(node, c))) sites.push({ ptr, node, kind: 'combinary' });
  });
  for (const s of sites) {
    const self: Member = { value: s.node, docPtr: s.ptr, role: 'definition' };
    if (s.kind === 'combinary') {
      for (const c of COMBINATORS) {
        const sib = Array.isArray(s.node[c]) ? combinarySiblings(s.node, c) : undefined;
        if (!sib) continue;
        (s.node[c] as unknown[]).forEach((b, i) => analyze([{ value: sib, docPtr: s.ptr, role: 'definition' }, ...expandItem({ value: b, docPtr: `${join(s.ptr, c)}/${i}`, role: 'definition' }, new Set())], `${join(s.ptr, c)}/${i}`));
      }
    } else analyze(expand(self), s.ptr);
  }

  // ---- BD-002: discriminator hierarchies ----
  const flattenedHierarchies = detectHierarchies(doc);

  // ---- the library merge ----
  const libErrors: { kind: ComposeErrorKind; message: string; pointer: string; values: unknown }[] = [];
  let value: Record<string, unknown>;
  try {
    value = merge(doc, {
      mergeRefSibling: profile.mergeRefSibling,
      mergeCombinarySibling: profile.mergeCombinarySibling,
      onMergeError: (message, path, values) => libErrors.push({ kind: mapLibraryMessage(message), message, pointer: pointerOf(path as (string | number)[]), values }),
      onRefResolveError: (message, path, ref) => libErrors.push({ kind: mapLibraryMessage(message), message, pointer: pointerOf(path as (string | number)[]), values: ref }),
    }) as Record<string, unknown>;
  } catch (e) {
    errors.push({ kind: mapLibraryMessage(String((e as Error).message)), pointer: '', members: [], detail: { message: String((e as Error).message) } });
    return { value: doc, errors, flattenedHierarchies, origins };
  }
  // allof-merge returns JavaScript-cyclic objects for a self-referencing $ref with siblings; the back edge becomes a
  // $ref to the ancestor it points to (the cycle point keeps a $ref), and shared nodes are unshared
  const cycles = breakCycles(value);
  value = JSON.parse(JSON.stringify(value)) as Record<string, unknown>;
  for (const le of libErrors) {
    if (errors.some((e) => e.pointer === le.pointer)) continue; // already explained by the pre-merge analysis
    let kind = le.kind;
    // the library intersects type names only; number with integer is satisfiable (library limitation, not a contradiction)
    const vals = Array.isArray(le.values) ? le.values : [];
    const typeNames = new Set(['string', 'number', 'integer', 'boolean', 'object', 'array', 'null']);
    if (vals.length > 1 && vals.every((v) => (typeof v === 'string' && typeNames.has(v)) || (Array.isArray(v) && v.every((x) => typeNames.has(String(x)))))) {
      const flat = vals.map((v) => new Set(Array.isArray(v) ? v.map(String) : [String(v)]));
      if (flat.some((s) => s.has('number')) && flat.some((s) => s.has('integer'))) kind = 'unsupported';
    }
    const site = sites.find((s) => s.ptr === le.pointer);
    errors.push({ kind, pointer: le.pointer, members: site ? originsOf(expand({ value: site.node, docPtr: site.ptr, role: 'definition' })) : [origins.lookup(le.pointer)].filter((o): o is NodeOrigin => !!o), detail: { message: le.message, values: le.values } });
  }

  // ---- post-merge checks: never silent ----
  walkWithContext(value, 'OpenAPI', (node, ctx, path) => {
    if (ctx === 'Schema' && isPlainObject(node) && Array.isArray(node.allOf)) {
      const ptr = pointerOf(path);
      if (!errors.some((e) => e.pointer === ptr || ptr.startsWith(e.pointer + '/'))) errors.push({ kind: 'unsupported', pointer: ptr, members: [origins.lookup(ptr)].filter((o): o is NodeOrigin => !!o), detail: { keyword: 'allOf', reason: 'allOf left unmerged by the pinned library (for example inside not)' } });
    }
  });
  for (const s of sites) {
    // combinator branches removed by the library's silent branch pruning
    const members = s.kind === 'combinary' ? [{ value: s.node, docPtr: s.ptr, role: 'definition' as Role }] : expand({ value: s.node, docPtr: s.ptr, role: 'definition' });
    for (const c of COMBINATORS) {
      const withC = members.filter((m) => isPlainObject(m.value) && Array.isArray(m.value[c]));
      if (withC.length !== 1) continue;
      const expected = ((withC[0]!.value as Record<string, unknown>)[c] as unknown[]).length;
      const got = getAt(value, [...parsePointer(s.ptr), c]);
      if (Array.isArray(got) && got.length < expected && !errors.some((e) => e.kind === 'conflict' && (e.pointer === s.ptr || e.pointer.startsWith(join(s.ptr, c))))) {
        errors.push({ kind: 'conflict', pointer: join(s.ptr, c), members: originsOf(withC), detail: { keyword: c, reason: 'branch removed by the library because it cannot be satisfied with the sibling keywords', expected, got: got.length } });
      }
    }
  }

  // ---- origin reconstruction (proposal P-3) ----
  const out = reconstructOrigins(doc, value, origins, expand);
  for (const c of cycles) {
    const o = out.lookup(c.to);
    if (o) out.set(c.at, { ...o, role: 'generated' });
  }
  errors.sort((a, b) => codePointCompare(a.pointer, b.pointer) || codePointCompare(a.kind, b.kind));
  return { value, errors, flattenedHierarchies, origins: out };
}

/** Find discriminator hierarchies: a component with a discriminator whose mapping targets, oneOf/anyOf members or other components use allOf with a $ref back to it. */
export function detectHierarchies(doc: Record<string, unknown>): { parent: string; children: string[] }[] {
  const schemas = (isPlainObject(doc.components) && isPlainObject((doc.components as Record<string, unknown>).schemas) ? (doc.components as Record<string, unknown>).schemas : {}) as Record<string, unknown>;
  const refName = (r: unknown) => (typeof r === 'string' && r.startsWith('#/components/schemas/') ? decodeURIComponent(r.slice('#/components/schemas/'.length)).replace(/~1/g, '/').replace(/~0/g, '~') : undefined);
  const out: { parent: string; children: string[] }[] = [];
  for (const [name, s] of Object.entries(schemas).sort((a, b) => codePointCompare(a[0], b[0]))) {
    if (!isPlainObject(s) || !isPlainObject(s.discriminator)) continue;
    const refsBack = (child: unknown) => isPlainObject(child) && Array.isArray(child.allOf) && (child.allOf as unknown[]).some((m) => isPlainObject(m) && refName(m.$ref) === name);
    const candidates = new Set<string>();
    const mapping = (s.discriminator as Record<string, unknown>).mapping;
    if (isPlainObject(mapping)) for (const v of Object.values(mapping)) { const n = refName(v); if (n) candidates.add(n); }
    for (const c of COMBINATORS) if (Array.isArray(s[c])) for (const m of s[c] as unknown[]) { const n = isPlainObject(m) ? refName(m.$ref) : undefined; if (n) candidates.add(n); }
    for (const [other, v] of Object.entries(schemas)) if (refsBack(v)) candidates.add(other);
    const children = [...candidates].filter((c) => refsBack(schemas[c])).sort(codePointCompare);
    if (children.length) out.push({ parent: name, children });
  }
  return out;
}

/**
 * Rebuild the origin index for the merged document: unchanged subtrees keep their entries; merged nodes get, per
 * keyword, the member that defines the merged value (first in application order), with the contributing members as
 * secondary origins when several define it.
 */
function reconstructOrigins(input: Record<string, unknown>, output: Record<string, unknown>, origins: OriginIndex, expand: (m: Member) => Member[]): OriginIndex {
  const idx = new OriginIndex();
  const sorted = [...origins.map.keys()].sort(codePointCompare);
  const lowerBound = (s: string) => { let lo = 0; let hi = sorted.length; while (lo < hi) { const mid = (lo + hi) >> 1; if (codePointCompare(sorted[mid]!, s) < 0) lo = mid + 1; else hi = mid; } return lo; };
  const reRole = (o: NodeOrigin, role: Role): NodeOrigin => (o.role === 'definition' ? { ...o, role } : o);
  const copySubtree = (from: string, to: string, role: Role) => {
    const exact = origins.map.get(from);
    if (exact) idx.set(to, exact.map((o) => reRole(o, role)));
    const pre = from + '/';
    for (let i = lowerBound(pre); i < sorted.length && sorted[i]!.startsWith(pre); i++) {
      idx.set(to + sorted[i]!.slice(from.length), origins.map.get(sorted[i]!)!.map((o) => reRole(o, role)));
    }
  };
  const originOf = (m: Member, sub = ''): NodeOrigin | undefined => {
    const o = origins.lookup(m.docPtr + sub);
    return o ? reRole(o, m.role) : undefined;
  };
  const setPrimary = (ptr: string, ms: Member[], sub: (m: Member) => string) => {
    const os = ms.map((m) => originOf(m, sub(m))).filter((o): o is NodeOrigin => !!o);
    if (os.length) idx.set(ptr, os);
  };

  const rec = (out: unknown, ptr: string, members: Member[], depth: number) => {
    const ex = members.flatMap((m) => expand(m));
    if (ex.length === 1 && deepEqual(ex[0]!.value, out)) {
      const m = ex[0]!;
      if (m.docPtr === ptr && m.role === 'definition') { copySubtree(m.docPtr, ptr, m.role); return; }
      setPrimary(ptr, [m], () => '');
      copySubtree(m.docPtr, ptr, m.role);
      return;
    }
    if (!isPlainObject(out) || depth > 64) { if (ex.length) setPrimary(ptr, ex, () => ''); return; }
    // the node itself: keep its own entry when it is defined in place, otherwise the first member
    // the node itself: the site that was merged (one member before expansion), else the first contributing member
    const own = ex.find((m) => m.docPtr === ptr);
    if (own && origins.map.get(ptr)) idx.set(ptr, origins.map.get(ptr)!);
    else if (members.length === 1 && ptr !== '') setPrimary(ptr, members, () => '');
    else if (ex.length && ptr !== '') setPrimary(ptr, [ex[0]!], () => '');
    for (const [k, v] of Object.entries(out)) {
      const kp = join(ptr, k);
      const contrib = ex.filter((m) => isPlainObject(m.value) && k in (m.value as object));
      if (!contrib.length) continue;
      const sub = (m: Member) => `/${escapePointer(k)}`;
      const childOf = (m: Member): Member => ({ value: (m.value as Record<string, unknown>)[k], docPtr: m.docPtr + sub(m), role: m.role });
      if (NAMED_SCHEMA_MAPS.has(k) && isPlainObject(v)) {
        setPrimary(kp, contrib, sub);
        for (const [name, child] of Object.entries(v)) {
          const cms = contrib.filter((m) => isPlainObject((m.value as Record<string, unknown>)[k]) && name in ((m.value as Record<string, unknown>)[k] as object))
            .map((m) => ({ value: ((m.value as Record<string, unknown>)[k] as Record<string, unknown>)[name], docPtr: join(m.docPtr + sub(m), name), role: m.role }));
          if (cms.length) rec(child, join(kp, name), cms, depth + 1);
        }
      } else if (SCHEMA_VALUED.has(k) && isPlainObject(v)) {
        rec(v, kp, contrib.map(childOf), depth + 1);
      } else if ((k === 'oneOf' || k === 'anyOf') && Array.isArray(v) && contrib.length === 1 && Array.isArray((contrib[0]!.value as Record<string, unknown>)[k]) && ((contrib[0]!.value as Record<string, unknown>)[k] as unknown[]).length === v.length) {
        const c = contrib[0]!;
        const sib = combinarySiblings(c.value as Record<string, unknown>, k);
        setPrimary(kp, [c], sub);
        v.forEach((branch, i) => {
          const b: Member = { value: ((c.value as Record<string, unknown>)[k] as unknown[])[i], docPtr: `${c.docPtr}${sub(c)}/${i}`, role: c.role };
          rec(branch, `${kp}/${i}`, sib ? [{ value: sib, docPtr: c.docPtr, role: c.role === 'definition' ? 'allOf-member' : c.role }, b] : [b], depth + 1);
        });
      } else if (contrib.length === 1 && deepEqual((contrib[0]!.value as Record<string, unknown>)[k], v)) {
        const c = contrib[0]!;
        setPrimary(kp, [c], sub);
        copySubtree(c.docPtr + sub(c), kp, c.role);
      } else {
        const exact = contrib.find((m) => deepEqual((m.value as Record<string, unknown>)[k], v));
        const ordered = exact ? [exact, ...contrib.filter((m) => m !== exact)] : contrib;
        setPrimary(kp, ordered, sub);
        if (isPlainObject(v) && contrib.length === 1) rec(v, kp, contrib.map(childOf), depth + 1);
      }
    }
  };
  rec(output, '', [{ value: input, docPtr: '', role: 'definition' }], 0);
  return idx;
}

/** Replace JavaScript back edges (an object inside itself) by `{ $ref: "#<ancestor pointer>" }`; returns the replacements. */
export function breakCycles(root: unknown): { at: string; to: string }[] {
  const out: { at: string; to: string }[] = [];
  const stack = new Map<object, string>();
  const walk = (v: unknown, ptr: string) => {
    if (!v || typeof v !== 'object') return;
    stack.set(v, ptr);
    const entries: [string | number, unknown][] = Array.isArray(v) ? v.map((x, i) => [i, x]) : Object.entries(v);
    for (const [k, x] of entries) {
      const cp = `${ptr}/${escapePointer(k)}`;
      if (x && typeof x === 'object' && stack.has(x)) {
        const to = stack.get(x)!;
        (v as Record<string | number, unknown>)[k] = { $ref: `#${to}` };
        out.push({ at: cp, to });
      } else walk(x, cp);
    }
    stack.delete(v);
  };
  walk(root, '');
  return out;
}
