/**
 * Pointer promotion (HLD §3.2 step 7, DD §6.13.6 step 1, M-30). Track A3.
 *
 * Every internal reference whose target is not a whole component schema, and every `$defs` entry, becomes a synthetic
 * component schema named by the naming policy for its position. Placement then treats it like any other component, so
 * it lands as a local schema in every operation that references it (named `<Op><Name>` when several do). `$defs` entries
 * and targets inside an operation are cut out of their owner (the owner references the new schema); sub-pointers of
 * other components are copied and the owner keeps its inline node. A target inside an operation records that
 * operation as the copy-group origin, so referrers link `copy-of` to the owner's file.
 */
import { clone, codePointCompare, escapePointer, isPlainObject } from '../util/canon.ts';
import { makeFinding, type Finding } from '../report/types.ts';
import { shorten } from '../layout/naming.ts';
import { componentRef, componentRefName, getPtr, internalPointer, pascalPart, physicalPointer, schemaPathWords, segsOf, setPtr, visitCtx } from './walk.ts';
import type { OperationIds } from './operations.ts';
import type { Obj } from './types.ts';

export interface SyntheticInfo {
  name: string;
  /** physical pointer of the target in the input document */
  pointer: string;
  kind: 'defs' | 'subpointer' | 'op-inline' | 'other';
  cutOut: boolean;
  /** operation that owns the target (copy-group origin) */
  ownerOp?: string;
  /** a pointer target that is not a `$defs` entry (extraction must not move the original node) */
  referenced: boolean;
}

export interface PromotionResult {
  synthetic: Map<string, SyntheticInfo>;
  /** pointers of nodes that other references target (the original node is kept inline) */
  pointerTargets: Set<string>;
  findings: Finding[];
  stopped?: { rule: string; reason: string };
}

const METHOD_RE = /^(get|put|post|delete|options|head|patch|trace)$/;

function lowest2xx(responses: unknown): string | undefined {
  if (!isPlainObject(responses)) return undefined;
  const s = Object.keys(responses).filter((k) => /^2(\d\d|XX)$/.test(k)).sort(codePointCompare);
  return s[0];
}

/** Word groups for a pointer inside an operation (`requestBody/content/<mt>/schema/...`). */
export function opPositionWords(op: Obj, opPascal: string, segs: string[], cbIds: Map<string, string>, pointerBase: string): string[] | undefined {
  if (segs[0] === 'callbacks' && segs.length > 4) {
    const cbPtr = `${pointerBase}/callbacks/${escapePointer(segs[1]!)}/${escapePointer(segs[2]!)}/${segs[3]}`;
    const cbId = cbIds.get(cbPtr);
    const cop = getPtr(op, '/' + segs.slice(0, 4).map(escapePointer).join('/'));
    return opPositionWords(isPlainObject(cop) ? cop : {}, pascalPart(cbId ?? segs[1]!), segs.slice(4), cbIds, cbPtr);
  }
  if (segs[0] === 'requestBody' && segs[1] === 'content' && segs[3] === 'schema') {
    const content = getPtr(op, '/requestBody/content');
    const multi = isPlainObject(content) && Object.keys(content).length > 1;
    return [opPascal, 'Request' + (multi ? pascalPart(segs[2]!) : ''), ...schemaPathWords(segs.slice(4))];
  }
  if (segs[0] === 'responses' && segs[2] === 'content' && segs[4] === 'schema') {
    const st = segs[1]!;
    const role = st === lowest2xx(op.responses) ? 'Response' : `Response${st === 'default' ? 'Default' : st}`;
    const content = getPtr(op, `/responses/${escapePointer(st)}/content`);
    const multi = isPlainObject(content) && Object.keys(content).length > 1;
    return [opPascal, role + (multi ? pascalPart(segs[3]!) : ''), ...schemaPathWords(segs.slice(5))];
  }
  if (segs[0] === 'responses' && segs[2] === 'headers' && segs[4] === 'schema') return [opPascal, `Header${pascalPart(segs[3]!)}`, ...schemaPathWords(segs.slice(5))];
  if (segs[0] === 'parameters' && segs.length >= 3) {
    const p = getPtr(op, `/parameters/${segs[1]}`);
    const name = isPlainObject(p) ? String(p.name ?? segs[1]) : segs[1]!;
    const rest = segs[2] === 'schema' ? segs.slice(3) : segs[2] === 'content' ? segs.slice(5) : segs.slice(2);
    return [opPascal, `Param${pascalPart(name)}`, ...schemaPathWords(rest)];
  }
  return undefined;
}

export function promotePointers(doc: Obj, ids: OperationIds, opts: { extractOff: boolean; names?: Record<string, string>; opPascal: (opId: string) => string }): PromotionResult {
  const findings: Finding[] = [];
  const res: PromotionResult = { synthetic: new Map(), pointerTargets: new Set(), findings };
  const original = clone(doc);
  const refMap = new Map<string, string>(); // raw ref → physical target pointer (targets and normalized component refs)
  const targets = new Map<string, { referenced: boolean; defs: boolean }>();
  const addTarget = (p: string, referenced: boolean, defs: boolean) => {
    const t = targets.get(p);
    if (t) { t.referenced ||= referenced; t.defs ||= defs; } else targets.set(p, { referenced, defs });
  };
  const consider = (raw: string, at: string) => {
    if (refMap.has(raw)) return;
    const ptr = internalPointer(raw);
    if (ptr === undefined || componentRefName(raw) !== undefined) return;
    if (ptr === '') {
      findings.push(makeFinding({ rule: 'RF-003', level: 'E', file: '<input>', pointer: at, template: 'root-reference', text: 'A schema reference to "#" points at the whole OpenAPI document, not at a schema.', actual: raw }));
      return;
    }
    const phys = physicalPointer(original, ptr);
    if (phys === undefined) {
      findings.push(makeFinding({ rule: 'RF-002', level: 'E', file: '<input>', pointer: at, template: 'reference-target-missing', text: `Reference ${raw} does not resolve.`, actual: raw }));
      return;
    }
    refMap.set(raw, phys);
    if (/^\/components\/schemas\/[^/]+$/.test(phys)) return; // whole component through a chain: normalize only
    addTarget(phys, true, false);
  };
  visitCtx(original, 'OpenAPI', (node, ctx, path) => {
    if (ctx !== 'Schema' || !isPlainObject(node)) return;
    const at = '/' + path.map((p) => escapePointer(p)).join('/');
    if (typeof node.$ref === 'string') consider(node.$ref, at);
    const d = node.discriminator;
    if (isPlainObject(d) && isPlainObject(d.mapping)) for (const v of Object.values(d.mapping)) if (typeof v === 'string') consider(v, at);
    if (isPlainObject(node.$defs)) for (const k of Object.keys(node.$defs)) addTarget(`${at === '/' ? '' : at}/$defs/${escapePointer(k)}`, false, true);
  });
  if (targets.size === 0) {
    rewriteRefs(doc, refMap, new Map());
    return res;
  }
  // classify and name
  const cbIds = new Map(ids.callbacks.map((c) => [c.pointer, c.operationId]));
  const opByPointer = new Map<string, string>();
  for (const o of ids.ops) { opByPointer.set(o.pointer, o.operationId); opByPointer.set(o.physical, o.operationId); }
  const existing = new Set(Object.keys(isPlainObject(original.components) && isPlainObject((original.components as Obj).schemas) ? (original.components as Obj).schemas as Obj : {}));
  const fold = new Map<string, string>();
  for (const n of existing) fold.set(n.toLowerCase(), n);
  const nameOf = new Map<string, string>();
  const infos: SyntheticInfo[] = [];
  for (const [ptr, t] of [...targets].sort((a, b) => codePointCompare(a[0], b[0]))) {
    const segs = segsOf(ptr);
    const isDefsEntry = segs[segs.length - 2] === '$defs';
    let kind: SyntheticInfo['kind'] = 'other';
    let ownerOp: string | undefined;
    let words: string[] | undefined;
    if (segs[0] === 'components' && segs[1] === 'schemas') {
      kind = segs.includes('$defs') ? 'defs' : 'subpointer';
      words = [segs[2]!, ...schemaPathWords(segs.slice(3))];
    } else {
      // inside an operation?
      for (let i = segs.length; i >= 3; i--) {
        const op = opByPointer.get('/' + segs.slice(0, i).map(escapePointer).join('/'));
        if (op !== undefined && METHOD_RE.test(segs[i - 1]!)) {
          kind = 'op-inline';
          ownerOp = op;
          const opVal = getPtr(original, '/' + segs.slice(0, i).map(escapePointer).join('/'));
          words = opPositionWords(isPlainObject(opVal) ? opVal : {}, opts.opPascal(op), segs.slice(i), cbIds, '/' + segs.slice(0, i).map(escapePointer).join('/'));
          break;
        }
      }
      if (!words) words = [pascalPart(segs[2] ?? segs[1] ?? 'Schema'), ...schemaPathWords(segs.slice(3))];
    }
    const cutOut = isDefsEntry || kind === 'op-inline';
    let name = opts.names?.[`#${ptr}`] ?? shorten(words.length ? words : ['Schema']).name;
    name = name.replace(/[^a-zA-Z0-9._-]/g, '');
    const clash = fold.get(name.toLowerCase());
    if (clash !== undefined) {
      findings.push(makeFinding({ rule: 'GR-009', level: 'E', file: '<input>', pointer: ptr, template: 'promotion-name-collision', text: `The promoted schema name ${name} for ${ptr} collides with ${clash}.`, actual: name, action: `Add a split.names entry "#${ptr}".` }));
      continue;
    }
    fold.set(name.toLowerCase(), name);
    nameOf.set(ptr, name);
    infos.push({ name, pointer: ptr, kind, cutOut, ...(ownerOp ? { ownerOp } : {}), referenced: t.referenced && !isDefsEntry });
    if (t.referenced && !cutOut) res.pointerTargets.add(ptr);
  }
  if (opts.extractOff) {
    for (const i of infos) findings.push(makeFinding({ rule: 'TR-006', level: 'E', file: '<input>', pointer: i.pointer, template: 'promotion-disabled', text: `The reference target ${i.pointer} is not a whole component and must be promoted to a local schema file, which --extract-inline off does not allow.`, fixability: 'manual', action: 'Re-run with --extract-inline objects, or change the input so the target is a component.' }));
  }
  const stopF = findings.find((f) => f.level === 'E');
  if (stopF) { res.stopped = { rule: stopF.rule, reason: stopF.message.text }; return res; }

  // capture values deepest first; cut out as we go
  const byDepth = [...infos].sort((a, b) => segsOf(b.pointer).length - segsOf(a.pointer).length || codePointCompare(a.pointer, b.pointer));
  const values = new Map<string, unknown>();
  for (const i of byDepth) {
    const v = stripDefs(clone(getPtr(doc, i.pointer)));
    values.set(i.name, v);
    if (i.cutOut && segsOf(i.pointer).slice(-2)[0] !== '$defs') setPtr(doc, i.pointer, { $ref: componentRef(i.name) });
  }
  // remove every $defs block from Schema positions of the document
  removeDefs(doc);
  const targetRef = new Map<string, string>();
  for (const i of infos) targetRef.set(i.pointer, componentRef(i.name));
  // add the synthetic components, then rewrite references everywhere
  const comps = ((doc.components ??= {}) as Obj);
  const schemas = ((comps.schemas ??= {}) as Obj);
  for (const i of infos) {
    schemas[i.name] = values.get(i.name);
    res.synthetic.set(i.name, i);
  }
  rewriteRefs(doc, refMap, targetRef);
  return res;
}

function stripDefs(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(stripDefs);
  if (!isPlainObject(v)) return v;
  const o: Obj = {};
  for (const [k, x] of Object.entries(v)) if (k !== '$defs') o[k] = stripDefs(x);
  return o;
}

function removeDefs(doc: Obj): void {
  visitCtx(doc, 'OpenAPI', (node, ctx) => {
    if (ctx === 'Schema' && isPlainObject(node) && '$defs' in node) delete node.$defs;
  });
}

function rewriteRefs(doc: Obj, refMap: Map<string, string>, targetRef: Map<string, string>): void {
  const map = (raw: string): string | undefined => {
    const phys = refMap.get(raw);
    if (phys === undefined) return undefined;
    const t = targetRef.get(phys);
    if (t) return t;
    const m = /^\/components\/schemas\/([^/]+)$/.exec(phys);
    return m ? `#${phys}` : undefined;
  };
  visitCtx(doc, 'OpenAPI', (node, ctx) => {
    if (ctx !== 'Schema' || !isPlainObject(node)) return;
    if (typeof node.$ref === 'string') { const n = map(node.$ref); if (n) node.$ref = n; }
    const d = node.discriminator;
    if (isPlainObject(d) && isPlainObject(d.mapping)) for (const [k, v] of Object.entries(d.mapping)) if (typeof v === 'string') { const n = map(v); if (n) (d.mapping as Obj)[k] = n; }
  });
}
