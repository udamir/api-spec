/**
 * Split input: load, snapshot, dialect check, multi-file bundling with `$defs` pre-promotion and the loss check
 * (HLD §3.2 steps 1–2, DD §6.13.1–6.13.2, M-24). Track A3.
 */
import { posix } from 'node:path';
import { parse as parseFast } from 'yaml';
import { clone, codePointCompare, isPlainObject, pointerOf } from '../util/canon.ts';
import { makeFinding, type Finding } from '../report/types.ts';
import { parseYaml, type ParsedYaml } from '../yaml/parse.ts';
import { nodeAt } from '../yaml/edit.ts';
import type { PlannedChange } from '../compare/types.ts';
import type { FileStore } from '../store/store.ts';
import { bundleFiles, collectAllRefs, isRemote, relRef, type SourceLoc } from './refBundler.ts';
import { filesSide, firstDifference, type Difference } from './equiv.ts';
import { componentRef, getPtr, pascalPart, schemaPathWords, segsOf } from './walk.ts';
import type { BundleFn, Obj } from './types.ts';

export interface InputFile { path: string; text: string; parsed?: ParsedYaml; value: unknown }

export interface InputOptions {
  upgrade?: boolean;
  allowRemote?: boolean;
  fetch?: (url: string) => Promise<string>;
  boundary?: string;
  bundler?: BundleFn;
  prePromoteDefs?: boolean;
  /** `split.names` overrides for hoisted names: key `<file>` or `<file>#<pointer>` → component name */
  names?: Record<string, string>;
  /** parse with ranges (needed to map findings to lines); files larger than this many bytes are parsed without ranges */
  rangeLimit?: number;
}

export interface InputResult {
  entry: string;
  doc: Obj;
  version: string;
  dialect: '3.0' | '3.1' | '2.0' | 'other';
  files: Map<string, InputFile>;
  multiFile: boolean;
  provenance: Map<string, SourceLoc>;
  planned: PlannedChange[];
  findings: Finding[];
  stopped?: { rule: string; reason: string };
  lossCheck?: { ok: boolean; difference?: Difference; ms: number };
  bundleMs: number;
  remoteFetches: string[];
  locate(pointer: string): { file: string; pointer: string; line?: number } | undefined;
}

const stop = (r: InputResult, rule: string, reason: string): InputResult => { r.stopped = { rule, reason }; return r; };

function parseFile(path: string, text: string, rangeLimit: number, findings: Finding[]): InputFile | undefined {
  if (text.length > rangeLimit) {
    try { return { path, text, value: parseFast(text, { uniqueKeys: true, maxAliasCount: -1 }) }; } catch (e) {
      findings.push(makeFinding({ rule: 'IN-001', level: 'E', file: path, template: 'syntax', text: `Input cannot be parsed: ${String(e).slice(0, 200)}.` }));
      return undefined;
    }
  }
  const parsed = parseYaml(text);
  // Split input is not an owned file: numeric keys (unquoted status codes) are read as strings, anchors are expanded.
  const lenient = (d: { rule: string; message: string }) => d.rule === 'IN-003' && (d.message === 'anchor-not-allowed' || d.message === 'non-string-key' || d.message === 'alias-not-allowed');
  const soft = parsed.diagnostics.filter(lenient);
  if (soft.length) findings.push(makeFinding({ rule: 'IN-003', level: 'W', file: path, template: 'input-lenient', text: `The input uses ${[...new Set(soft.map((d) => d.message))].join(', ')} (${soft.length}x); split reads it as plain JSON-compatible data.`, actual: soft.length }));
  const errs = parsed.diagnostics.filter((d) => !lenient(d));
  for (const d of errs) findings.push(makeFinding({ rule: d.rule, level: 'E', file: path, ...(d.range ? { range: d.range } : {}), template: d.message, text: `YAML input problem: ${d.message}.` }));
  if (errs.length) return undefined;
  return { path, text, parsed, value: parsed.doc.toJS({ maxAliasCount: -1 }) };
}

function dialectOf(v: unknown): { version: string; dialect: InputResult['dialect'] } {
  if (!isPlainObject(v)) return { version: '', dialect: 'other' };
  if (typeof v.swagger === 'string') return { version: v.swagger, dialect: v.swagger.startsWith('2.') ? '2.0' : 'other' };
  const o = String(v.openapi ?? '');
  if (/^3\.1\.\d+$/.test(o)) return { version: o, dialect: '3.1' };
  if (/^3\.0\.\d+$/.test(o)) return { version: o, dialect: '3.0' };
  return { version: o, dialect: 'other' };
}

function fileStem(p: string): string {
  const base = p.split('/').pop() ?? p;
  return base.replace(/\.(json|yaml|yml)$/i, '');
}

/** Load the split input through the store (boundary-checked), bundle it into one document and verify the bundle. */
export async function loadInput(store: FileStore, entry: string, o: InputOptions = {}): Promise<InputResult> {
  const findings: Finding[] = [];
  const files = new Map<string, InputFile>();
  const remoteFetches: string[] = [];
  const rangeLimit = o.rangeLimit ?? 4_000_000;
  const r: InputResult = {
    entry, doc: {}, version: '', dialect: 'other', files, multiFile: false, provenance: new Map(), planned: [], findings, bundleMs: 0, remoteFetches,
    locate: () => undefined,
  };
  const bytes = await store.read(entry);
  if (!bytes) {
    findings.push(makeFinding({ rule: 'RF-002', level: 'E', file: entry, template: 'input-missing', text: 'Split input file does not exist.' }));
    return stop(r, 'RF-002', `input ${entry} not found`);
  }
  const root = parseFile(entry, Buffer.from(bytes).toString('utf8'), rangeLimit, findings);
  if (!root) return stop(r, findings[0]?.rule ?? 'IN-001', 'input cannot be parsed');
  files.set(entry, root);
  const d = dialectOf(root.value);
  r.version = d.version;
  r.dialect = d.dialect;
  if (d.dialect === '2.0') {
    findings.push(makeFinding({ rule: 'IN-005', level: 'E', file: entry, pointer: '/swagger', template: 'swagger-2', text: 'Swagger 2.0 input is not supported. Convert it to OpenAPI 3.x first with a dedicated tool (for example swagger2openapi), then run split --upgrade.', actual: d.version, action: 'Convert the input with swagger2openapi (or an equivalent tool) and re-run apicli split --upgrade.' }));
    return stop(r, 'IN-005', 'Swagger 2.0 input; convert to OpenAPI 3.x first');
  }
  if (d.dialect === '3.0' && !o.upgrade) {
    findings.push(makeFinding({ rule: 'IN-005', level: 'E', file: entry, pointer: '/openapi', template: 'dialect-3.0', text: `OpenAPI ${d.version} input needs --upgrade (the tree supports 3.1 only).`, actual: d.version, expected: '3.1.x', action: 'Re-run with --upgrade.', command: 'apicli split <input> --out <dir> --upgrade' }));
    return stop(r, 'IN-005', `OpenAPI ${d.version} without --upgrade`);
  }
  if (d.dialect === 'other') {
    findings.push(makeFinding({ rule: 'IN-005', level: 'E', file: entry, pointer: '/openapi', template: 'dialect', text: `Unsupported OpenAPI version ${JSON.stringify(d.version)}; the tree supports 3.1.x (3.0.x with --upgrade).`, actual: d.version }));
    return stop(r, 'IN-005', `unsupported version ${d.version}`);
  }

  // ---- discover the reference closure (store closure, boundary, remote policy)
  const boundary = (o.boundary ?? posix.dirname(entry)).replace(/^\.$/, '').replace(/\/$/, '');
  const parent = new Map<string, { file: string; pointer: string }>();
  const chainOf = (file: string, pointer: string) => {
    const out: { file: string; pointer: string; role: string }[] = [{ file, pointer, role: 'reference' }];
    let cur = parent.get(file);
    while (cur && out.length < 64) { out.push({ ...cur, role: 'referenced-from' }); cur = parent.get(cur.file); }
    return out;
  };
  const queue = [entry];
  const seen = new Set([entry]);
  let refused = false;
  while (queue.length) {
    const f = queue.shift()!;
    const fv = files.get(f)!.value;
    for (const { ref, path } of collectAllRefs(fv)) {
      const hash = ref.indexOf('#');
      const filePart = hash < 0 ? ref : ref.slice(0, hash);
      if (!filePart) continue;
      const pointer = pointerOf(path.map(String));
      let target: string;
      if (isRemote(filePart) || isRemote(f)) {
        target = isRemote(filePart) ? filePart : new URL(filePart, f).href;
        if (!o.allowRemote) {
          findings.push(makeFinding({ rule: 'RF-001', level: 'E', file: f, pointer, template: 'remote-refused', text: `Remote reference ${target} is refused (use --allow-remote).`, actual: ref, related: chainOf(f, pointer), action: 'Re-run with --allow-remote, or vendor the file into the input directory.' }));
          refused = true;
          continue;
        }
      } else {
        if (filePart.startsWith('/') || filePart.includes('\\') || /^[a-z][a-z0-9+.-]*:/i.test(filePart)) {
          findings.push(makeFinding({ rule: 'RF-001', level: 'E', file: f, pointer, template: 'boundary', text: `Reference ${ref} is absolute or uses an unsupported scheme.`, actual: ref, related: chainOf(f, pointer) }));
          refused = true;
          continue;
        }
        target = posix.normalize(posix.join(posix.dirname(f), filePart));
        const inside = boundary === '' ? !target.startsWith('../') && target !== '..' : target.startsWith(boundary + '/');
        if (!inside) {
          findings.push(makeFinding({ rule: 'RF-001', level: 'E', file: f, pointer, template: 'boundary', text: `Reference ${ref} leaves the input boundary ${boundary || '.'}; it was not read.`, actual: ref, related: chainOf(f, pointer) }));
          refused = true;
          continue;
        }
      }
      if (seen.has(target)) continue;
      seen.add(target);
      parent.set(target, { file: f, pointer });
      let text: string | undefined;
      if (isRemote(target)) {
        try {
          remoteFetches.push(target);
          text = o.fetch ? await o.fetch(target) : await (await fetch(target)).text();
        } catch (e) { text = undefined; }
      } else {
        const b = await store.read(target);
        text = b ? Buffer.from(b).toString('utf8') : undefined;
      }
      if (text === undefined) {
        if (path.some((p) => String(p).startsWith('x-'))) {
          findings.push(makeFinding({ rule: 'RF-007', level: 'W', file: f, pointer, template: 'auxiliary-reference-missing', text: `Referenced file ${target} inside an extension does not exist; the extension value is kept as written.`, actual: ref, related: chainOf(f, pointer) }));
          continue;
        }
        findings.push(makeFinding({ rule: 'RF-002', level: 'E', file: f, pointer, template: 'reference-target-missing', text: `Referenced file ${target} does not exist.`, actual: ref, related: chainOf(f, pointer) }));
        refused = true;
        continue;
      }
      if (!/\.(ya?ml|json)$/i.test(target.split('#')[0]!.split('?')[0]!) && !isRemote(target)) { files.set(target, { path: target, text, value: text }); continue; }
      const pf = parseFile(target, text, rangeLimit, findings);
      if (!pf) { refused = true; continue; }
      files.set(target, pf);
      queue.push(target);
    }
  }
  if (refused) return stop(r, findings.find((x) => x.level === 'E')?.rule ?? 'RF-002', 'input references cannot all be read');

  r.multiFile = files.size > 1;
  const lineOf = (file: string, pointer: string): number | undefined => {
    const f = files.get(file);
    if (!f?.parsed) return undefined;
    const segs = segsOf(pointer);
    for (let i = segs.length; i >= 0; i--) {
      const n = nodeAt(f.parsed.doc, segs.slice(0, i)) as never;
      const rg = n ? f.parsed.rangeOf(n) : undefined;
      if (rg) return rg.startLine;
    }
    return undefined;
  };
  if (!r.multiFile) {
    r.doc = clone(root.value) as Obj;
    r.provenance.set('', { file: entry, pointer: '' });
    r.locate = (p) => ({ file: entry, pointer: p, ...(lineOf(entry, p) !== undefined ? { line: lineOf(entry, p)! } : {}) });
    return r;
  }

  // ---- $defs pre-promotion (DD §6.13.2 step 2)
  const bundleFilesMap = new Map<string, unknown>();
  for (const [p, f] of files) bundleFilesMap.set(p, clone(f.value));
  const synthetic = new Map<string, { file: string; pointer: string; name: string }>(); // synthetic path → origin
  if (o.prePromoteDefs !== false) prePromoteDefs(entry, bundleFilesMap, synthetic);

  // ---- bundle
  let out;
  try {
    out = await bundleFiles(entry, bundleFilesMap, { ...(o.bundler ? { bundler: o.bundler } : {}) });
  } catch (e) {
    findings.push(makeFinding({ rule: 'RF-006', level: 'E', file: entry, template: 'bundler-failed', text: `api-ref-bundler failed: ${String(e).slice(0, 300)}.` }));
    return stop(r, 'RF-006', 'bundler failed');
  }
  r.bundleMs = out.ms;
  findings.push(...out.findings);
  if (out.findings.some((f) => f.level === 'E')) return stop(r, 'RF-002', 'bundler could not resolve every reference');
  const doc = out.doc;
  // provenance: map synthetic files back to the original $defs entries
  for (const [ptr, src] of out.provenance) {
    const syn = synthetic.get(src.file);
    r.provenance.set(ptr, syn ? { file: syn.file, pointer: syn.pointer + src.pointer } : src);
  }
  // hoisted names and GR-009 (the bundler silently suffixes colliding names)
  const rootComps = isPlainObject(root.value) && isPlainObject(root.value.components) ? root.value.components : {};
  const renames: [string, string, string][] = [];
  for (const [ptr, src] of [...out.provenance].sort((a, b) => codePointCompare(a[0], b[0]))) {
    const m = /^\/components\/([^/]+)\/([^/]+)$/.exec(ptr);
    if (!m || src.file === entry) continue;
    const kind = m[1]!;
    const name = m[2]!.replace(/~1/g, '/').replace(/~0/g, '~');
    const existing = isPlainObject(rootComps[kind]) ? (rootComps[kind] as Obj)[name] : undefined;
    if (existing !== undefined && !(isPlainObject(existing) && typeof existing.$ref === 'string')) continue; // root component
    const v = getPtr(doc, ptr);
    const id = isPlainObject(v) && typeof (v.$id ?? v.id) === 'string' ? String(v.$id ?? v.id) : undefined;
    const expected = existing !== undefined ? name : id ?? fileStem(src.pointer || src.file);
    const override = o.names?.[`${src.file}#${src.pointer}`] ?? o.names?.[src.file];
    if (override) { if (override !== name) renames.push([kind, name, override]); continue; }
    if (name !== expected) {
      const syn = synthetic.get(src.file);
      const origin = syn ? `${syn.file}#${syn.pointer}` : `${src.file}${src.pointer ? '#' + src.pointer : ''}`;
      findings.push(makeFinding({
        rule: 'GR-009', level: 'E', file: src.file, pointer: src.pointer, template: 'hoisted-name-collision',
        text: `The hoisted component name ${expected} (from ${origin}) collides with another component; the bundler would have named it ${name}.`,
        actual: name, expected, action: `Add a split.names entry for ${origin}.`,
        choices: [{ label: `name ${origin}`, command: `set split.names["${origin}"] in apispectree.yaml` }],
      }));
    }
  }
  if (findings.some((f) => f.rule === 'GR-009')) return stop(r, 'GR-009', 'hoisted component names collide; add split.names entries');
  for (const [kind, from, to] of renames) renameComponentInDoc(doc, kind, from, to, r.provenance);

  // planned promotions for $defs entries that became components
  for (const [ptr, src] of out.provenance) {
    const syn = synthetic.get(src.file);
    if (!syn || src.pointer !== '') continue;
    const m = /^\/components\/schemas\/([^/]+)$/.exec(ptr);
    if (!m) continue;
    r.planned.push({ type: 'promotion', source: { file: syn.file, pointer: syn.pointer }, name: m[1]!.replace(/~1/g, '/').replace(/~0/g, '~'), file: '' });
  }

  // ---- loss check (DD §6.13.2 step 4)
  const t1 = performance.now();
  const rawSide = filesSide(new Map([...files].map(([p, f]) => [p, f.value])));
  const bSide = filesSide(new Map([['<bundle>', doc]]));
  const hoisted = new Set([...out.provenance.keys()].filter((p) => /^\/components\/[^/]+\/[^/]+$/.test(p)));
  const rootV = root.value as Obj;
  const diff = firstDifference(rawSide, { file: entry, ptr: '' }, bSide, { file: '<bundle>', ptr: '' }, {
    ignoreKeys: new Set(['$defs']),
    allowExtraB: (path, key) => {
      if (path === '' && key === 'components') return !isPlainObject(rootV.components);
      if (path === '/components') return !(isPlainObject(rootV.components) && key in rootV.components);
      return hoisted.has(`${path}/${key.replace(/~/g, '~0').replace(/\//g, '~1')}`);
    },
  });
  r.lossCheck = { ok: !diff, ...(diff ? { difference: diff } : {}), ms: performance.now() - t1 };
  if (diff) {
    const at = diff.a ?? { file: entry, pointer: diff.path };
    findings.push(makeFinding({
      rule: 'NM-008', level: 'E', file: at.file, pointer: at.pointer, template: 'bundle-loss',
      text: `The bundled input differs from the direct dereference of the raw input at ${diff.path} (${diff.reason}); the bundler lost content, so split stops.`,
      actual: diff, identityPath: diff.path,
    }));
    return stop(r, 'NM-008', `bundler loss at ${diff.path}: ${diff.reason}`);
  }
  r.doc = doc;
  r.locate = (p) => {
    let best: string | undefined;
    for (const k of r.provenance.keys()) if ((p === k || p.startsWith(k + '/') || k === '') && (best === undefined || k.length > best.length)) best = k;
    if (best === undefined) return undefined;
    const src = r.provenance.get(best)!;
    const pointer = src.pointer + p.slice(best.length);
    const line = lineOf(src.file, pointer);
    return { file: src.file, pointer, ...(line !== undefined ? { line } : {}) };
  };
  return r;
}

/**
 * Turn every `$defs` entry of an external file into a synthetic in-memory file `<dir>/$defs/<Name>.yaml` and rewrite
 * every pointer into it (from inside the file or from other files) as a file reference. The synthetic file's own
 * references are rebased to its new directory.
 */
export function prePromoteDefs(entry: string, filesMap: Map<string, unknown>, synthetic: Map<string, { file: string; pointer: string; name: string }>): void {
  interface Entry { file: string; pointer: string; name: string; syn: string }
  const entries: Entry[] = [];
  const findDefs = (file: string, v: unknown, segs: string[]) => {
    if (Array.isArray(v)) { v.forEach((x, i) => findDefs(file, x, [...segs, String(i)])); return; }
    if (!isPlainObject(v)) return;
    for (const [k, x] of Object.entries(v)) {
      if (k === '$defs' && isPlainObject(x)) {
        for (const [dn, dv] of Object.entries(x)) {
          const ptrSegs = [...segs, '$defs', dn];
          const name = [pascalPart(fileStem(file)) || 'Schema', ...schemaPathWords(ptrSegs)].join('');
          entries.push({ file, pointer: pointerOf(ptrSegs), name, syn: `${posix.dirname(file)}/$defs/${name}.yaml` });
          findDefs(file, dv, ptrSegs);
        }
      } else if (k !== '$ref') findDefs(file, x, [...segs, k]);
    }
  };
  for (const [p, v] of filesMap) if (p !== entry && !isRemote(p)) findDefs(p, v, []);
  if (!entries.length) return;
  const within = (file: string, pointer: string): { e: Entry; rest: string } | undefined => {
    let best: Entry | undefined;
    for (const e of entries) if (e.file === file && (pointer === e.pointer || pointer.startsWith(e.pointer + '/')) && (!best || e.pointer.length > best.pointer.length)) best = e;
    return best ? { e: best, rest: pointer.slice(best.pointer.length) } : undefined;
  };
  const stripDefs = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(stripDefs);
    if (!isPlainObject(v)) return v;
    const o: Obj = {};
    for (const [k, x] of Object.entries(v)) if (k !== '$defs') o[k] = k === '$ref' ? x : stripDefs(x);
    return o;
  };
  /** rewrite refs of `v` that was located in `origFile` and now lives in `newFile` */
  const rewrite = (v: unknown, origFile: string, newFile: string): unknown => {
    if (Array.isArray(v)) return v.map((x) => rewrite(x, origFile, newFile));
    if (!isPlainObject(v)) return v;
    const o: Obj = {};
    for (const [k, x] of Object.entries(v)) {
      if (k === '$ref' && typeof x === 'string' && !isRemote(x)) {
        const hash = x.indexOf('#');
        const filePart = hash < 0 ? x : x.slice(0, hash);
        const frag = hash < 0 ? '' : x.slice(hash + 1);
        const tFile = filePart ? posix.normalize(posix.join(posix.dirname(origFile), filePart)) : origFile;
        const hit = frag.startsWith('/') ? within(tFile, frag) : undefined;
        if (hit) o[k] = relRef(newFile, hit.e.syn) + (hit.rest ? '#' + hit.rest : '');
        else if (newFile !== origFile) o[k] = relRef(newFile, tFile) + (frag ? '#' + frag : '');
        else o[k] = x;
      } else o[k] = rewrite(x, origFile, newFile);
    }
    return o;
  };
  for (const e of entries) {
    const content = stripDefs(clone(getPtr(filesMap.get(e.file), e.pointer)));
    filesMap.set(e.syn, rewrite(content, e.file, e.syn));
    synthetic.set(e.syn, { file: e.file, pointer: e.pointer, name: e.name });
  }
  for (const [p, v] of [...filesMap]) {
    if (synthetic.has(p) || isRemote(p)) continue;
    filesMap.set(p, rewrite(p === entry ? v : stripDefs(v), p, p));
  }
}

/** Rename a component in a bundled document and rewrite every internal reference to it. */
export function renameComponentInDoc(doc: Obj, kind: string, from: string, to: string, provenance?: Map<string, SourceLoc>): void {
  const comps = doc.components as Obj | undefined;
  const bag = comps?.[kind] as Obj | undefined;
  if (!bag || !(from in bag)) return;
  comps![kind] = Object.fromEntries(Object.entries(bag).map(([k, v]) => [k === from ? to : k, v]));
  const oldRef = `#/components/${kind}/${from.replace(/~/g, '~0').replace(/\//g, '~1')}`;
  const newRef = kind === 'schemas' ? componentRef(to) : `#/components/${kind}/${to}`;
  const walk = (v: unknown): void => {
    if (Array.isArray(v)) { v.forEach(walk); return; }
    if (!isPlainObject(v)) return;
    if (typeof v.$ref === 'string' && (v.$ref === oldRef || v.$ref.startsWith(oldRef + '/'))) v.$ref = newRef + v.$ref.slice(oldRef.length);
    for (const x of Object.values(v)) walk(x);
  };
  walk(doc);
  if (provenance) {
    const op = oldRef.slice(1);
    for (const [k, s] of [...provenance]) if (k === op || k.startsWith(op + '/')) { provenance.delete(k); provenance.set(newRef.slice(1) + k.slice(op.length), s); }
  }
}
