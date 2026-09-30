/**
 * Tree emission: copies, names, files, related-schema links, derived schemas for validation siblings, extraction,
 * example placement and relative reference rewriting (HLD §3.2 steps 6–9, DD §6.13.4 steps 4 and 6, §6.13.6; M-27,
 * M-29, M-31, M-32). Track A3.
 */
import { canonicalJson, clone, codePointCompare, escapePointer, isPlainObject, sha256 } from '../util/canon.ts';
import { folderPascal, routeFolder } from '../layout/paths.ts';
import { SHARED_EXAMPLE_KEY } from './errorResponses.ts';
import type { Manifest } from '../layout/manifest.ts';
import { buildRootIndex, rootIndexEnabled } from '../layout/rootIndex.ts';
import { childContext, elementContext } from '../oas/context.ts';
import { makeFinding, type Finding } from '../report/types.ts';
import { checkBudget, encodeName, foldKey } from '../layout/encode.ts';
import { schemaName, shorten } from '../layout/naming.ts';
import { serializeValue } from '../yaml/serialize.ts';
import type { LinkKind } from '../yaml/header.ts';
import { relativeLink } from '../layout/linkGraph.ts';
import type { PlannedChange } from '../compare/types.ts';
import type { UseClass } from '../graph/graph.ts';
import { componentRefName, schemaPathWords, type Seg } from './walk.ts';
import { isRootPath, useClassAt, type PlacementPlan } from './placement.ts';
import { opPositionWords, type SyntheticInfo } from './promote.ts';
import { mergeSiblings, splitSiblings } from './siblings.ts';
import { exampleFile, exampleSlot } from './examples.ts';
import { shouldExtract, unsafeToMove, type ExtractPolicy } from './extract.ts';
import type { PlannedOperation } from './operations.ts';
import type { CopyGroupOut, Obj, PlacementKind } from './types.ts';

export type Mode = 'copy' | 'errLocal' | 'typeLocal';
const EXPORTS = '~exports';

export interface EmitInput {
  root: string;
  rootDoc: Obj;
  schemas: Obj;
  securitySchemes: Obj;
  ops: PlannedOperation[];
  callbackIds: Map<string, string>;
  pathsExtra: Obj;
  plan: PlacementPlan;
  synthetic: Map<string, SyntheticInfo>;
  pointerTargets: Set<string>;
  extract: ExtractPolicy;
  names: Record<string, string>;
  opPascal(opId: string): string;
  manifest: Obj;
  clonePrefixLength: number;
  maxPathLength?: number;
  /** layout (paths style: holders are resource folders, HLD 1.10); default folders */
  layout?: Manifest['layout'];
}

export interface EmitResult {
  files: Map<string, string>;
  values: Map<string, unknown>;
  planned: PlannedChange[];
  findings: Finding[];
  copyGroups: CopyGroupOut[];
  stopped?: { rule: string; reason: string };
  copiesPerComponent: Record<string, number>;
  largestCopyGroup: number;
}

interface CopyEntry { holder: string; component: string; mode: Mode; name: string; path: string }

type FileMode = 'opfile' | Mode | 'shared' | 'export' | 'exception' | 'root';

interface Env {
  holder: string;
  mode: FileMode;
  file: string;
  /** schema name of the file (schema files) */
  name?: string;
  /** input pointer of the value root */
  source: string;
  /** operation value (opfile) for use classes */
  op?: PlannedOperation;
  /** fixed use class for files cut out of an operation file (extracted, derived) */
  fixedCls?: UseClass;
  local: boolean;
  /** copy-group key of the file (for grouping extractions made in copies) */
  groupKey?: string;
  groupOrigin?: boolean;
}

const ERR = (c: string) => c === 'error' || c === 'callback-error';

export function emitTree(inp: EmitInput): EmitResult {
  const { plan } = inp;
  const kind = plan.kind;
  const findings: Finding[] = [];
  const planned: PlannedChange[] = [];
  const out = new Map<string, { value: unknown; ctx: string; links: { kind: LinkKind; target: string }[] }>();
  const R = (rel: string) => (inp.root ? `${inp.root}/${rel}` : rel);
  // A holder owns copies, local schemas and examples: the operationId (folders layout) or the resource folder (paths layout).
  const paths = inp.layout?.style === 'paths';
  const holderByOp = new Map<string, string>();
  for (const op of inp.ops) holderByOp.set(op.operationId, paths ? routeFolder(inp.layout!, op.route) : op.operationId);
  const holderOf = (opId: string) => holderByOp.get(opId) ?? opId;
  const opFolder = (holder: string) => (paths ? R(holder) : R(`operations/${encodeName(holder, 'operationId')}`));
  const schemaDir = paths ? '_schemas' : 'schemas'; // paths layout: underscore so the folder does not read like a path segment
  const holderPascal = (holder: string) => (paths ? folderPascal(holder) : inp.opPascal(holder));
  const opFile = (op: PlannedOperation) => (paths ? `${R(holderOf(op.operationId))}/${encodeName(op.operationId, 'operationId')}.yaml` : `${opFolder(op.operationId)}/operation.yaml`);
  const sharedDir: Partial<Record<PlacementKind, string>> = { enum: 'shared/enums', type: 'shared/types', error: 'shared/errors', exception: 'shared/schemas', export: 'exports' };
  // Shared (enum/type/error/exception) names: a split.names entry `shared/<component>` overrides; otherwise characters
  // outside the component-name pattern (^[a-zA-Z0-9._-]+$) are removed. A changed name is a planned rename (cBridge finding).
  const sharedNames = new Map<string, string>();
  const sharedName = (c: string): string => {
    let n = sharedNames.get(c);
    if (n === undefined) {
      n = inp.names[`shared/${c}`] ?? c.replace(/[^a-zA-Z0-9._-]/g, '');
      if (!n) n = 'Schema' + sha256(c).slice(0, 6);
      sharedNames.set(c, n);
      if (n !== c) planned.push({ type: 'rename', kind: 'schema', from: c, to: n });
    }
    return n;
  };
  const sharedPath = (c: string) => R(`${sharedDir[kind.get(c)!]}/${encodeName(sharedName(c), 'component')}.yaml`);
  const addLink = (file: string, k: LinkKind, target: string, final = false) => {
    const f = out.get(file);
    if (f && !f.links.some((l) => l.kind === k && l.target === target)) f.links.push({ kind: k, target });
    else if (!f && !final) pendingLinks.push([file, k, target]);
    else if (!f) findings.push(makeFinding({ rule: 'IS-013', level: 'W', file: target, template: 'link-target-missing', text: `Internal: link ${k} to ${file} has no file.` }));
  };
  const pendingLinks: [string, LinkKind, string][] = [];

  // ---- global name registry (TR-013 / GR-009 after ASCII case folding)
  const names = new Map<string, string>(); // fold → owner description
  const claim = (name: string, owner: string): boolean => {
    const k = foldKey(name);
    const prev = names.get(k);
    if (prev !== undefined && prev !== owner) {
      findings.push(makeFinding({ rule: 'GR-009', level: 'E', file: '<input>', template: 'planned-name-collision', text: `The planned model name ${name} (${owner}) collides with ${prev} after ASCII case folding.`, actual: name, action: 'Add a split.names entry for one of them.' }));
      return false;
    }
    names.set(k, owner);
    return true;
  };
  for (const c of [...kind.keys()].sort(codePointCompare)) if (kind.get(c) !== 'copies') claim(sharedName(c), `shared ${c}`);

  // ---- targets
  interface Target { file: string; shared: boolean; local?: { mode: Mode } }
  const copies = new Map<string, CopyEntry>(); // key holder\0c\0mode
  const ckey = (h: string, c: string, m: Mode) => `${h}\0${c}\0${m}`;
  const decide = (holder: string, from: FileMode, c: string, use?: { cls: string; root: boolean }): { shared: true } | { shared: false; mode: Mode } => {
    const k = kind.get(c);
    if (k === 'copies') return { shared: false, mode: 'copy' };
    if (k === 'type' && from === 'opfile' && use?.root) return { shared: false, mode: 'typeLocal' };
    if (k === 'error' && holder !== EXPORTS) {
      if (from === 'errLocal') return { shared: false, mode: 'errLocal' };
      if (from === 'opfile' && use && !ERR(use.cls)) return { shared: false, mode: 'errLocal' };
    }
    return { shared: true };
  };

  // prepass: which local copies exist
  const queue: CopyEntry[] = [];
  const register = (holder: string, c: string, mode: Mode) => {
    const k = ckey(holder, c, mode);
    if (copies.has(k)) return;
    const e: CopyEntry = { holder, component: c, mode, name: '', path: '' };
    copies.set(k, e);
    queue.push(e);
  };
  for (const op of inp.ops) {
    for (const u of plan.uses.get(op.operationId) ?? []) {
      const d = decide(holderOf(op.operationId), 'opfile', u.component, { cls: u.cls, root: u.root });
      if (!d.shared) register(holderOf(op.operationId), u.component, d.mode);
    }
  }
  for (const c of [...kind.keys()].sort(codePointCompare)) {
    if (kind.get(c) !== 'export') continue;
    for (const d of plan.edges.get(c) ?? []) if (kind.get(d) === 'copies') register(EXPORTS, d, 'copy');
  }
  for (let qi = 0; qi < queue.length; qi++) {
    const e = queue[qi]!;
    for (const d of plan.edges.get(e.component) ?? []) {
      const dec = decide(e.holder, e.mode, d);
      if (!dec.shared) register(e.holder, d, dec.mode);
    }
  }
  // names and paths
  const holdersOf = new Map<string, string[]>();
  for (const e of copies.values()) if (e.mode === 'copy') { const l = holdersOf.get(e.component); if (l) l.push(e.holder); else holdersOf.set(e.component, [e.holder]); }
  const sortedCopies = [...copies.values()].sort((a, b) => codePointCompare(a.component, b.component) || codePointCompare(a.holder, b.holder) || codePointCompare(a.mode, b.mode));
  for (const e of sortedCopies) {
    const override = inp.names[`${e.holder === EXPORTS ? 'exports' : e.holder}/${e.component}`];
    const real = (holdersOf.get(e.component) ?? []).filter((h) => h !== EXPORTS);
    let name: string;
    if (override) name = override;
    else if (e.holder === EXPORTS) name = e.component.startsWith('Export') ? `Export${e.component}` : shorten(['Export', e.component]).name;
    else if (e.mode !== 'copy') name = shorten([holderPascal(e.holder), e.component]).name;
    else if (real.length === 1 && !inp.synthetic.get(e.component)?.ownerOp) name = e.component;
    else name = schemaName(holderPascal(e.holder), { role: 'copy', original: e.component }).name;
    name = name.replace(/[^a-zA-Z0-9._-]/g, '');
    e.name = name;
    e.path = e.holder === EXPORTS ? R(`exports/${encodeName(name, 'component')}.yaml`) : `${opFolder(e.holder)}/${schemaDir}/${encodeName(name, 'component')}.yaml`;
    claim(name, `${e.holder}/${e.component}${e.mode === 'copy' ? '' : ' (' + e.mode + ')'}`);
  }
  const copyOf = (holder: string, c: string, mode: Mode) => copies.get(ckey(holder, c, mode))!;
  const targetFor = (env: Env, c: string, path: Seg[]): Target => {
    let use: { cls: string; root: boolean } | undefined;
    if (env.mode === 'opfile') use = env.fixedCls ? { cls: env.fixedCls, root: false } : { cls: useClassAt(env.op!.operationId, env.op!.value, path), root: isRootPath(path) };
    const d = decide(env.holder, env.mode, c, use);
    if (d.shared) {
      if (kind.get(c) === 'copies') return { file: sharedPath(c), shared: true };
      return { file: sharedPath(c), shared: true };
    }
    const e = copies.get(ckey(env.holder, c, d.mode));
    if (!e) {
      // should not happen; register lazily for robustness
      register(env.holder, c, d.mode);
      findings.push(makeFinding({ rule: 'RF-006', level: 'W', file: env.file, template: 'late-copy', text: `Internal: copy of ${c} for ${env.holder} was not planned.` }));
      return { file: sharedPath(c), shared: true };
    }
    return { file: e.path, shared: false, local: { mode: d.mode } };
  };
  const rel = (from: string, to: string) => relativeLink(from, to);

  // ---- emission of values
  const taken = new Map<string, Set<string>>(); // example file names per holder
  const exampleByContent = new Map<string, string>();
  const opExamples = new Map<string, Obj>(); // paths layout: operationId → examples file value
  const sharedExamples = new Map<string, Obj>(); // standard error-response examples: model → examples file value (decision 54)
  const exDir = paths ? '_examples' : 'examples';
  const extractionGroups = new Map<string, { path: string; origin: boolean }[]>();
  const newSchemaFile = (env: Env, name: string, owner: string): { path: string; ok: boolean } => {
    const ok = claim(name, owner);
    let path: string;
    if (env.holder === EXPORTS) path = R(`exports/${encodeName(name, 'component')}.yaml`);
    else if (env.mode === 'shared' || env.mode === 'exception') path = `${env.file.slice(0, env.file.lastIndexOf('/'))}/${encodeName(name, 'component')}.yaml`;
    else path = `${opFolder(env.holder)}/${schemaDir}/${encodeName(name, 'component')}.yaml`;
    return { path, ok };
  };
  const positionWords = (env: Env, path: Seg[]): string[] => {
    if (env.mode === 'opfile' && !env.name) {
      const w = opPositionWords(env.op!.value, inp.opPascal(env.op!.operationId), path.map(String), inp.callbackIds, env.op!.pointer);
      if (w) return w;
      return [inp.opPascal(env.op!.operationId), ...schemaPathWords(path)];
    }
    const w = schemaPathWords(path);
    return [env.name ?? 'Schema', ...(w.length ? w : [])];
  };
  const put = (path: string, value: unknown, ctx: string) => {
    if (out.has(path)) findings.push(makeFinding({ rule: 'GR-009', level: 'E', file: path, template: 'file-collision', text: `Two planned files have the same path ${path}.` }));
    out.set(path, { value, ctx, links: [] });
  };

  const emit = (v: unknown, ctx: string, env: Env, path: Seg[], level: number): unknown => {
    if (ctx === 'Opaque') return clone(v);
    if (ctx === 'Schema' && isPlainObject(v)) return emitSchema(v, env, path, level);
    if (Array.isArray(v)) return v.map((x, i) => emit(x, elementContext(ctx, i, x), env, [...path, i], level));
    if (!isPlainObject(v)) return v;
    const o: Obj = {};
    for (const [k, x] of Object.entries(v)) {
      const cctx = childContext(ctx, k, x);
      if (k === 'examples' && cctx === 'map<Example>' && env.mode === 'opfile' && isPlainObject(x)) {
        o[k] = emitExampleMap(x, env, [...path, k]);
        continue;
      }
      o[k] = emit(x, cctx, env, [...path, k], level);
    }
    return o;
  };

  const emitExampleMap = (m: Obj, env: Env, path: Seg[]): Obj => {
    const op = env.op!;
    const slot = exampleSlot(op.value, path, (prefix) => inp.callbackIds.get(`${op.pointer}/${prefix.map((p) => escapePointer(p)).join('/')}`));
    const res: Obj = {};
    const h = env.holder;
    const t = taken.get(h) ?? taken.set(h, new Set()).get(h)!;
    for (const [name, ex] of Object.entries(m)) {
      if (!slot || !isPlainObject(ex) || typeof ex.$ref === 'string') { res[name] = clone(ex); continue; }
      const std = ex[SHARED_EXAMPLE_KEY];
      if (typeof std === 'string') {
        // a standard example of a shared error response: written once to shared/examples/<Model>.yaml
        const cut = std.indexOf('/');
        const model = std.slice(0, cut);
        const exName = std.slice(cut + 1);
        const bag = sharedExamples.get(model) ?? sharedExamples.set(model, {}).get(model)!;
        const { [SHARED_EXAMPLE_KEY]: _m, ...plain } = ex;
        bag[exName] ??= clone(plain);
        const file = R(`shared/examples/${encodeName(model, 'component')}.yaml`);
        res[name] = { $ref: `${rel(env.file, file)}#/${fragmentSegment(exName)}` };
        continue;
      }
      if (paths) {
        // paths layout (HLD 1.10): all examples of an operation in one file, referenced by pointer
        const group = slot.media !== undefined ? `${slot.slot}:${slot.media}` : slot.slot;
        const doc = opExamples.get(op.operationId) ?? opExamples.set(op.operationId, {}).get(op.operationId)!;
        const g = (doc[group] ??= {}) as Obj;
        g[name] = clone(ex);
        const file = `${opFolder(h)}/${exDir}/${encodeName(op.operationId, 'operationId')}.yaml`;
        res[name] = { $ref: `${rel(env.file, file)}#/${[group, name].map(fragmentSegment).join('/')}` };
        continue;
      }
      // examples/ is shared by the operations of a holder: an identical example is written once (HLD 1.10)
      const key = `${h}\0${slot.slot}\0${slot.media}\0${name}\0${canonicalJson(ex)}`;
      let p = exampleByContent.get(key);
      if (!p) {
        const file = exampleFile(slot.slot, slot.media, name, t);
        p = `${opFolder(h)}/examples/${file}`;
        put(p, clone(ex), 'Example');
        exampleByContent.set(key, p);
      }
      res[name] = { $ref: rel(env.file, p) };
    }
    return res;
  };

  const emitSchema = (s: Obj, env: Env, path: Seg[], level: number): unknown => {
    // $ref to a component
    if (typeof s.$ref === 'string') {
      const c = componentRefName(s.$ref);
      if (c !== undefined && kind.has(c)) {
        const t = targetFor(env, c, path);
        const k = kind.get(c)!;
        const { annotations, validation } = splitSiblings(s);
        if (t.shared && env.mode !== 'root' && (k === 'enum' || k === 'type' || k === 'error') && Object.keys(validation).length) {
          const derived = makeDerived(env, path, c, t.file, validation);
          return { $ref: rel(env.file, derived), ...emitRest(annotations, env, path, level) };
        }
        const rest: Obj = {};
        for (const [kk, vv] of Object.entries(s)) if (kk !== '$ref') rest[kk] = vv;
        return { $ref: rel(env.file, t.file), ...emitRest(rest, env, path, level) };
      }
    }
    // extraction (not at a schema file root)
    const isFileRoot = path.length === 0 && (env.mode !== 'opfile' || env.name !== undefined);
    if (!isFileRoot && env.local && shouldExtract(s, level, inp.extract)) {
      const src = pointerJoin(env.source, path);
      const bad = unsafeToMove(s);
      if (inp.pointerTargets.has(src) || bad) {
        findings.push(makeFinding({ rule: 'GR-003', level: 'W', file: env.file, pointer: pointerJoin('', path), template: 'extraction-precondition', text: bad ? `Inline object not extracted: it contains ${bad}.` : `Inline object not extracted: another reference points into it (${src}), so moving it would change that reference's target.`, fixability: 'manual', action: 'Extract it by hand after deciding how the pointer target should be named.' }));
      } else {
        const name = shorten(positionWords(env, path)).name.replace(/[^a-zA-Z0-9._-]/g, '');
        const f = newSchemaFile(env, name, `extraction ${src}`);
        if (f.ok) {
          const cls = env.mode === 'opfile' ? env.fixedCls ?? useClassAt(env.op!.operationId, env.op!.value, path) : env.fixedCls;
          const child: Env = { ...env, file: f.path, name, source: src, ...(cls ? { fixedCls: cls } : {}), groupKey: env.groupKey ? `${env.groupKey}\0${pointerJoin('', path)}` : undefined, groupOrigin: env.groupOrigin ?? false };
          put(f.path, null, 'Schema');
          out.get(f.path)!.value = emitSchema(s, child, [], 1);
          planned.push({ type: 'extraction', source: { file: '<input>', pointer: src }, name, file: f.path });
          if (child.groupKey) { const l = extractionGroups.get(child.groupKey); const x = { path: f.path, origin: !!env.groupOrigin }; if (l) l.push(x); else extractionGroups.set(child.groupKey, [x]); }
          return { $ref: rel(env.file, f.path) };
        }
      }
    }
    const o: Obj = {};
    for (const [k, x] of Object.entries(s)) {
      if (k === 'examples' && !paths && env.local && (env.mode !== 'opfile' || env.name !== undefined) && Array.isArray(x) && env.holder !== EXPORTS) {
        o['x-aspec-examples'] = bindExamples(x, env, path);
        continue;
      }
      if (k === 'discriminator' && isPlainObject(x) && isPlainObject(x.mapping)) {
        const m: Obj = {};
        for (const [mk, mv] of Object.entries(x.mapping)) {
          const c = typeof mv === 'string' ? componentRefName(mv) : undefined;
          m[mk] = c !== undefined && kind.has(c) ? rel(env.file, targetFor(env, c, path).file) : mv;
        }
        o[k] = { ...clone(x), mapping: m };
        continue;
      }
      const cctx = childContext('Schema', k, x);
      if (cctx === 'map<Schema>' && isPlainObject(x)) {
        const mo: Obj = {};
        for (const [pk, pv] of Object.entries(x)) {
          const lv = k === 'properties' || k === 'patternProperties' ? (isObjectSchema(pv) ? level + 1 : level) : level;
          mo[pk] = isPlainObject(pv) ? emitSchema(pv, env, [...path, k, pk], lv) : clone(pv);
        }
        o[k] = mo;
      } else if (cctx === 'Schema' && isPlainObject(x)) {
        const lv = (k === 'items' || k === 'additionalProperties') && isObjectSchema(x) ? level + 1 : level;
        o[k] = emitSchema(x, env, [...path, k], lv);
      } else if (cctx === 'list<Schema>' && Array.isArray(x)) {
        o[k] = x.map((el, i) => (isPlainObject(el) ? emitSchema(el, env, [...path, k, i], level) : clone(el)));
      } else o[k] = clone(x);
    }
    return o;
  };
  const emitRest = (rest: Obj, env: Env, path: Seg[], level: number): Obj => {
    const o: Obj = {};
    for (const [k, x] of Object.entries(rest)) {
      const cctx = childContext('Schema', k, x);
      o[k] = cctx === 'Schema' && isPlainObject(x) ? emitSchema(x, env, [...path, k], level) : cctx === 'map<Schema>' && isPlainObject(x) ? Object.fromEntries(Object.entries(x).map(([pk, pv]) => [pk, isPlainObject(pv) ? emitSchema(pv, env, [...path, k, pk], level + 1) : clone(pv)])) : cctx === 'list<Schema>' && Array.isArray(x) ? x.map((el, i) => (isPlainObject(el) ? emitSchema(el, env, [...path, k, i], level) : clone(el))) : clone(x);
    }
    return o;
  };

  const derivedByKey = new Map<string, string>();
  const makeDerived = (env: Env, path: Seg[], c: string, sharedFile: string, validation: Obj): string => {
    const src = pointerJoin(env.source, path);
    const words = path.length === 0 && env.name ? [env.name, c] : positionWords(env, path);
    const name = shorten(words).name.replace(/[^a-zA-Z0-9._-]/g, '');
    const key = `${env.holder}\0${name}`;
    const prev = derivedByKey.get(key);
    if (prev) return prev;
    const f = newSchemaFile(env, name, `derived ${src}`);
    derivedByKey.set(key, f.path);
    const cls = env.mode === 'opfile' ? env.fixedCls ?? useClassAt(env.op!.operationId, env.op!.value, path) : env.fixedCls;
    const child: Env = { ...env, file: f.path, name, source: `/components/schemas/${escapePointer(c)}`, ...(cls ? { fixedCls: cls } : {}), groupKey: undefined, groupOrigin: false };
    const merged = mergeSiblings(inp.schemas[c] as Obj, validation);
    put(f.path, null, 'Schema');
    out.get(f.path)!.value = emitSchema(merged, child, [], 1);
    out.get(f.path)!.links.push({ kind: 'derived-from', target: sharedFile });
    addLink(sharedFile, 'derived', f.path);
    planned.push({ type: 'promotion', source: { file: '<input>', pointer: src }, name, file: f.path });
    return f.path;
  };

  const bindExamples = (values: unknown[], env: Env, path: Seg[]): string[] => {
    const holder = env.holder;
    const t = taken.get(holder) ?? taken.set(holder, new Set()).get(holder)!;
    const slot = `schema-${[env.name ?? 'Schema', ...schemaPathWords(path)].join('')}`;
    return values.map((v, i) => {
      const file = exampleFile(slot, undefined, String(i + 1), t);
      const p = `${opFolder(holder)}/examples/${file}`;
      put(p, { value: clone(v) }, 'Example');
      return rel(env.file, p);
    });
  };

  // ---- operations
  for (const op of inp.ops) {
    const file = opFile(op);
    const env: Env = { holder: holderOf(op.operationId), mode: 'opfile', file, source: op.pointer, op, local: true };
    put(file, null, 'Operation');
    out.get(file)!.value = emit(op.value, 'Operation', env, [], 1);
  }
  for (const op of inp.ops) {
    const ex = opExamples.get(op.operationId);
    if (ex) put(`${opFolder(holderOf(op.operationId))}/${exDir}/${encodeName(op.operationId, 'operationId')}.yaml`, ex, 'map<map<Example>>');
  }
  for (const [model, ex] of [...sharedExamples].sort((a, b) => codePointCompare(a[0], b[0]))) put(R(`shared/examples/${encodeName(model, 'component')}.yaml`), ex, 'map<Example>');
  // ---- copies
  const groupOrigin = new Map<string, string>(); // component → origin holder (regular copies)
  for (const [c, hs] of holdersOf) {
    const real = hs.filter((h) => h !== EXPORTS).sort(codePointCompare);
    const ownOp = inp.synthetic.get(c)?.ownerOp;
    const own = ownOp ? holderOf(ownOp) : undefined;
    groupOrigin.set(c, own && real.includes(own) ? own : real[0] ?? hs[0]!);
  }
  for (const e of sortedCopies) {
    const src = `/components/schemas/${escapePointer(e.component)}`;
    const isOrigin = e.mode === 'copy' ? groupOrigin.get(e.component) === e.holder : false;
    const env: Env = { holder: e.holder, mode: e.holder === EXPORTS ? 'export' : e.mode, file: e.path, name: e.name, source: src, local: e.holder !== EXPORTS, groupKey: `${e.component}\0${e.mode === 'copy' ? 'copy' : 'shared'}`, groupOrigin: isOrigin };
    if (e.holder === EXPORTS) env.mode = 'export';
    put(e.path, null, 'Schema');
    const value = e.mode === 'copy' && e.holder === EXPORTS ? emitSchema(inp.schemas[e.component] as Obj, { ...env, mode: 'export' }, [], 1) : emitSchema(inp.schemas[e.component] as Obj, env, [], 1);
    out.get(e.path)!.value = value;
  }
  // ---- shared, exception and export files
  for (const c of [...kind.keys()].sort(codePointCompare)) {
    const k = kind.get(c)!;
    if (k === 'copies') continue;
    const p = sharedPath(c);
    const mode: FileMode = k === 'export' ? 'export' : k === 'exception' ? 'exception' : 'shared';
    const env: Env = { holder: k === 'export' ? EXPORTS : `~shared`, mode, file: p, name: c, source: `/components/schemas/${escapePointer(c)}`, local: false, groupKey: `${c}\0shared`, groupOrigin: true };
    put(p, null, 'Schema');
    out.get(p)!.value = emitSchema(inp.schemas[c] as Obj, env, [], 1);
  }
  // ---- security schemes
  for (const [n, v] of Object.entries(inp.securitySchemes).sort((a, b) => codePointCompare(a[0], b[0]))) put(R(`shared/securitySchemes/${encodeName(n, 'component')}.yaml`), clone(v), 'SecurityScheme');
  // ---- root and manifest
  const rootVal: Obj = {};
  for (const [k, v] of Object.entries(inp.rootDoc)) {
    if (k === 'paths' || k === 'webhooks' || k === 'components') continue;
    rootVal[k] = clone(v);
  }
  if (Object.keys(inp.pathsExtra).length) {
    const env: Env = { holder: '~root', mode: 'root', file: R('openapi.yaml'), source: '/paths', local: false };
    const pe: Obj = {};
    for (const [p, item] of Object.entries(inp.pathsExtra)) pe[p] = emit(item, 'PathItem', { ...env, source: `/paths/${escapePointer(p)}` }, [], 1);
    rootVal['x-aspec-paths'] = pe;
    for (const [c] of kind) void c;
  }
  if (inp.layout && rootIndexEnabled(inp.layout)) Object.assign(rootVal, buildRootIndex(R('openapi.yaml'), inp.ops.map((op) => ({ file: opFile(op), route: op.route }))));
  put(R('openapi.yaml'), rootVal, 'OpenAPI');
  put('aspec.yaml', inp.manifest, 'Opaque');

  // ---- copy groups and links
  const copyGroups: CopyGroupOut[] = [];
  const copiesPerComponent: Record<string, number> = {};
  const byComp = new Map<string, CopyEntry[]>();
  for (const e of sortedCopies) { const l = byComp.get(e.component); if (l) l.push(e); else byComp.set(e.component, [e]); }
  for (const [c, list] of [...byComp].sort((a, b) => codePointCompare(a[0], b[0]))) {
    const regular = list.filter((e) => e.mode === 'copy');
    const locals = list.filter((e) => e.mode !== 'copy');
    if (regular.length) copiesPerComponent[c] = regular.length;
    if (regular.length >= 2) {
      const originHolder = groupOrigin.get(c)!;
      const origin = regular.find((e) => e.holder === originHolder)!;
      const members = regular.filter((e) => e !== origin);
      for (const m of members) { addLink(m.path, 'copy-of', origin.path); addLink(origin.path, 'copy', m.path); }
      copyGroups.push({ component: c, origin: origin.path, members: members.map((m) => m.path).sort(codePointCompare) });
    }
    if (locals.length) {
      const origin = sharedPath(c);
      for (const m of locals) { addLink(m.path, 'copy-of', origin); addLink(origin, 'copy', m.path); }
      copyGroups.push({ component: c, origin, members: locals.map((m) => m.path).sort(codePointCompare) });
      copiesPerComponent[c] = (copiesPerComponent[c] ?? 0) + locals.length;
    }
    // planned change
    const syn = inp.synthetic.get(c);
    if (syn) {
      for (const e of list) planned.push({ type: 'promotion', source: { file: '<input>', pointer: syn.pointer }, name: e.name, file: e.path });
    } else {
      const cps = list.map((e) => ({ operationId: e.holder === EXPORTS ? 'exports' : e.holder, name: e.name, file: e.path }));
      if (kind.get(c) !== 'copies') cps.unshift({ operationId: '', name: c, file: sharedPath(c) });
      planned.push({ type: 'copy', component: c, copies: cps });
    }
  }
  for (const c of [...kind.keys()].sort(codePointCompare)) {
    if (kind.get(c) === 'copies' || byComp.has(c)) continue;
    const syn = inp.synthetic.get(c);
    if (syn) planned.push({ type: 'promotion', source: { file: '<input>', pointer: syn.pointer }, name: c, file: sharedPath(c) });
    else planned.push({ type: 'relocation', from: { file: '<input>', pointer: `/components/schemas/${escapePointer(c)}` }, to: { file: sharedPath(c), pointer: '' } });
  }
  // extraction groups inside copy groups
  for (const [, list] of extractionGroups) {
    if (list.length < 2) continue;
    const origin = list.find((x) => x.origin) ?? [...list].sort((a, b) => codePointCompare(a.path, b.path))[0]!;
    for (const m of list) if (m !== origin) { addLink(m.path, 'copy-of', origin.path); addLink(origin.path, 'copy', m.path); }
    copyGroups.push({ component: `extraction:${origin.path}`, origin: origin.path, members: list.filter((m) => m !== origin).map((m) => m.path).sort(codePointCompare) });
  }
  for (const [f, k, t] of pendingLinks.splice(0)) addLink(f, k, t, true);

  // ---- budget (TR-015)
  for (const p of out.keys()) {
    for (const v of checkBudget(p, { clonePrefixLength: inp.clonePrefixLength, ...(inp.maxPathLength ? { maxPathLength: inp.maxPathLength } : {}) })) {
      findings.push(makeFinding({ rule: 'TR-015', level: 'E', file: p, template: 'name-length', text: `Planned path exceeds the ${v.reason} length budget (${v.length} > ${v.limit}).`, actual: v.length, expected: v.limit, action: 'Add split.operationIds or split.names entries with shorter names.' }));
    }
  }
  // ---- serialize
  const files = new Map<string, string>();
  const values = new Map<string, unknown>();
  for (const [p, f] of [...out].sort((a, b) => codePointCompare(a[0], b[0]))) {
    const links = f.links.map((l) => ({ kind: l.kind, target: rel(p, l.target) }));
    files.set(p, serializeValue(f.value, f.ctx, { links }));
    values.set(p, f.value);
  }
  const groupSizes = copyGroups.map((g) => g.members.length + 1);
  const res: EmitResult = { files, values, planned, findings, copyGroups, copiesPerComponent, largestCopyGroup: groupSizes.length ? Math.max(...groupSizes) : 0 };
  const stopF = findings.find((f) => f.level === 'E');
  if (stopF) res.stopped = { rule: stopF.rule, reason: stopF.message.text };
  return res;
}

function isObjectSchema(v: unknown): boolean {
  return isPlainObject(v) && typeof v.$ref !== 'string' && (v.type === 'object' || isPlainObject(v.properties));
}

/** JSON Pointer segment for a URI fragment: RFC 6901 escaping, then percent-encoding of characters a fragment may not carry. */
function fragmentSegment(seg: string): string {
  return escapePointer(seg).replace(/[^A-Za-z0-9\-._~!$&'()*+,;=:@]/g, (c) => encodeURIComponent(c));
}

function pointerJoin(base: string, path: Seg[]): string {
  return base + path.map((p) => '/' + escapePointer(p)).join('');
}
