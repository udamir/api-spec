import { clone, codePointCompare, getAt, isPlainObject, parsePointer, pointerOf } from '../util/canon.ts';
import { walkWithContext } from '../oas/context.ts';
import { orderValue } from '../normalize/order.ts';
import { serializeValue } from '../yaml/serialize.ts';
import { fastEmit } from '../yaml/fastemit.ts';
import { assemble, OriginIndex } from '../assemble/assemble.ts';
import { buildGraph } from '../graph/graph.ts';
import { makeFinding, sortFindings, type Finding } from '../report/types.ts';
import { sourceDigest } from '../store/store.ts';
import { compose } from '../compose/compose.ts';
import type { Tree } from '../layout/tree.ts';
import { inlineExampleRefs } from './examples.ts';
import { materializeAndStrip, stripUserExtensions } from './materialize.ts';
import { buildSourceMap, pruneOrigins, type SourceMap } from './sourcemap.ts';
import { isEntityTree, normalizeViews, stripViewAnnotations, type NormalizedComponent } from '../entity/normalize.ts';
import { projectExamples } from '../entity/examples.ts';

export { writeOutputSet, verifyOutputSet, type OutputFile, type BundleManifest } from './output.ts';
export { buildSourceMap, lookupSourceMap, type SourceMap } from './sourcemap.ts';

export interface BundleOptions {
  allof: 'merge' | 'keep';
  refs?: 'internal';
  format?: 'yaml' | 'json';
  /** `--skip-check`: bundle despite blocking findings and mark the output `x-aspec-unchecked: true` */
  skipCheck?: boolean;
  /** `bundle.stampSource`: add `x-aspec-source` (the source digest) to `info` */
  stampSource?: boolean;
  /** `bundle.stripExtensions`: globs of user extensions to remove */
  stripExtensions?: string[];
  removeUnusedAfterMerge?: boolean;
  /**
   * Entity model (EMD §3.7, E-36): `normalize` runs view normalization before composition; `off` keeps the views as
   * authored. Default: `normalize` for trees with `model/` entities, `off` otherwise (v1.8 trees are unchanged).
   */
  views?: 'normalize' | 'off';
  /** `x-aspec-view` annotations on normalized components; default true for `allof: keep` (the generator output) */
  annotateViews?: boolean;
  /** how normalization treats `false` exclusions (default `drop`) */
  exclusions?: 'drop' | 'forbid';
  /**
   * Examples in the model (EMD §13.8, E-61): `project` fills media-type examples from `model/<E>/examples.yaml`
   * through the normalized views. Default: `project` when views are normalized.
   */
  modelExamples?: 'project' | 'off';
}

export interface BundleResult {
  /** undefined when the check stage blocked the bundle */
  doc: Record<string, unknown> | undefined;
  origins: OriginIndex;
  findings: Finding[];
  text: string;
  /** true when blocking findings stop the bundle (check stage, BD-001/BD-003, BD-004) */
  blocked: boolean;
  sourceDigest: string;
  /** BD-002 input for callers */
  flattenedHierarchies: { parent: string; children: string[] }[];
  /** normalized entity-model components (final name → what it is), when views were normalized */
  views?: Map<string, NormalizedComponent>;
}

const BLOCKING = (f: Finding) => f.level === 'E' || f.level === 'N';

/**
 * Check stage used by bundle until the lint runner exists: the tree's own findings (IN, TR), unresolved references
 * from the graph (RF-002, TR-006) and raw-byte rules that the parser does not see (CRLF line endings, BOM).
 */
export function preBundleCheck(tree: Tree): Finding[] {
  const out: Finding[] = [...tree.findings];
  for (const f of [...tree.files.values()].sort((a, b) => codePointCompare(a.path, b.path))) {
    if (f.kind === 'template-file' || f.kind === 'sync-record') continue;
    if (f.text.includes('\r')) out.push(makeFinding({ rule: 'IN-001', level: 'E', file: f.path, template: 'line-endings', text: 'File has CR or CRLF line endings; tree files use LF (check core.autocrlf).', fixability: 'safe', action: 'Normalize line endings to LF (git config core.autocrlf false or input, then re-checkout).' }));
    if (f.text.charCodeAt(0) === 0xfeff) out.push(makeFinding({ rule: 'IN-001', level: 'E', file: f.path, template: 'byte-order-mark', text: 'File starts with a byte-order mark.' }));
  }
  for (const e of buildGraph(tree).edges) {
    if (!e.error) continue;
    const rule = e.error === 'fragment' ? 'TR-006' : 'RF-002';
    out.push(makeFinding({ rule, level: 'E', file: e.from, pointer: e.pointer, template: `reference-${e.error}`, text: `Reference ${e.raw} is not resolvable in the tree (${e.error}).`, actual: e.raw }));
  }
  return out;
}

/** Steps 2–4 of the pipeline: assemble plus example inlining (TC-E07-07 compares this with api-ref-bundler's own result). */
export async function assembleAndInline(tree: Tree): Promise<{ doc: Record<string, unknown>; origins: OriginIndex; findings: Finding[] }> {
  const a = assemble(tree);
  const inl = await inlineExampleRefs(tree, a.doc, a.origins, () => buildGraph(tree));
  return { doc: inl.doc, origins: a.origins, findings: inl.findings };
}

/** Minimal OA-001 stand-in until the lint engine (E-13) is wired in: structure and internal reference resolution. */
export function validateOutput(doc: Record<string, unknown>): string[] {
  const problems: string[] = [];
  if (typeof doc.openapi !== 'string' || !/^3\.1\.\d+$/.test(doc.openapi)) problems.push('openapi must be 3.1.x');
  const info = doc.info as Record<string, unknown> | undefined;
  if (!isPlainObject(info) || typeof info.title !== 'string' || typeof info.version !== 'string') problems.push('info.title and info.version are required');
  if (!doc.paths && !doc.webhooks && !doc.components) problems.push('paths, webhooks or components is required');
  walkWithContext(doc, 'OpenAPI', (node, _ctx, path) => {
    if (!isPlainObject(node) || typeof node.$ref !== 'string') return;
    const r = node.$ref;
    if (!r.startsWith('#/')) { problems.push(`external reference left at ${pointerOf(path)}: ${r}`); return; }
    let target: unknown;
    try { target = getAt(doc, parsePointer(r)); } catch { target = undefined; }
    if (target === undefined) problems.push(`unresolved internal reference at ${pointerOf(path)}: ${r}`);
  });
  return problems;
}

/** Remove component schemas no operation, webhook or kept component reaches (exports are always kept). */
export function removeUnused(doc: Record<string, unknown>, keep: Set<string>): string[] {
  const schemas = (doc.components as Record<string, unknown> | undefined)?.schemas as Record<string, unknown> | undefined;
  if (!isPlainObject(schemas)) return [];
  const reached = new Set<string>(keep);
  // $ref values and discriminator mapping values that name a component schema
  const refsIn = (v: unknown, acc: Set<string>) => {
    const stack = [v];
    while (stack.length) {
      const x = stack.pop();
      if (Array.isArray(x)) stack.push(...x);
      else if (isPlainObject(x)) for (const y of Object.values(x)) {
        if (typeof y === 'string' && y.startsWith('#/components/schemas/')) acc.add(y.slice('#/components/schemas/'.length).split('/')[0]!);
        else stack.push(y);
      }
    }
  };
  const roots = new Set<string>();
  const { components: _c, ...rest } = doc;
  void _c;
  refsIn(rest, roots);
  for (const r of roots) reached.add(r);
  const queue = [...reached];
  while (queue.length) {
    const n = queue.pop()!;
    const s = new Set<string>();
    refsIn(schemas[n], s);
    for (const t of s) if (!reached.has(t)) { reached.add(t); queue.push(t); }
  }
  const removed = Object.keys(schemas).filter((n) => !reached.has(n)).sort(codePointCompare);
  for (const n of removed) delete schemas[n];
  return removed;
}

/**
 * Bundle pipeline (HLD §4.2, DD §6.15), steps 1–8, for one output. Pure with respect to the file system:
 * `writeOutputSet` writes the result.
 */
export async function bundleTree(tree: Tree, opts: BundleOptions): Promise<BundleResult & { sourceMap(output: string): SourceMap }> {
  return (await bundleOutputs(tree, [opts]))[0]!;
}

/** Canonical output text: the fast emitter when it is certain (byte-identical, E-20 TC-17b), else the library serializer. */
function outputText(doc: Record<string, unknown>, format: BundleOptions['format']): string {
  if (format === 'json') return JSON.stringify(doc, null, 2) + '\n';
  return fastEmit(doc, 'OpenAPI', {}, { ordered: true }) ?? serializeValue(doc, 'OpenAPI');
}

/**
 * Several outputs of one tree (E-27): the check stage, the source digest, assembly, example inlining and binding
 * materialization (steps 1–5) run once and are shared; composition, post-processing, validation and serialization
 * (steps 6–8) run per output. `text` is produced on first access, so callers that only need the document (review)
 * never serialize. Results are identical to one `bundleTree` call per output.
 */
export async function bundleOutputs(tree: Tree, list: BundleOptions[]): Promise<(BundleResult & { sourceMap(output: string): SourceMap })[]> {
  const digest = await sourceDigest(tree.store, tree.root, tree.manifestPath);
  const empty = (blockedFindings: Finding[]) => ({ doc: undefined, origins: new OriginIndex(), findings: sortFindings(blockedFindings), text: '', blocked: true, sourceDigest: digest, flattenedHierarchies: [], sourceMap: () => ({ version: 1 as const, output: '', sourceDigest: `sha256:${digest}`, mappings: {} }) });
  // 1. check first
  const checked = preBundleCheck(tree);
  const runnable = list.map((o) => o.skipCheck || !checked.some(BLOCKING));
  // 2–5. assemble, map references, inline examples, materialize bindings, strip tree-only extensions (shared)
  let shared: { doc: Record<string, unknown>; origins: OriginIndex; findings: Finding[] } | undefined;
  if (runnable.some(Boolean)) {
    const stage = await assembleAndInline(tree);
    const doc = clone(stage.doc);
    const findings = [...stage.findings, ...materializeAndStrip(tree, doc, stage.origins)];
    shared = { doc, origins: stage.origins, findings };
  }
  // entity model: view normalization and example projection (shared by the outputs that ask for it)
  const entityTree = isEntityTree(tree);
  const wantViews = (o: BundleOptions) => (o.views ?? (entityTree ? 'normalize' : 'off')) === 'normalize';
  const normCache = new Map<string, { doc: Record<string, unknown>; origins: OriginIndex; findings: Finding[]; views: Map<string, NormalizedComponent> }>();
  const normalized = (o: BundleOptions) => {
    const key = `${o.exclusions ?? 'drop'}|${(o.modelExamples ?? 'project')}`;
    let n = normCache.get(key);
    if (!n) {
      const r = normalizeViews(tree, shared!.doc, shared!.origins, { annotate: true, exclusions: o.exclusions ?? 'drop' });
      const findings = [...r.findings];
      if ((o.modelExamples ?? 'project') === 'project') // invalid projected examples are left out of the output; check (CC-010) reports them as errors
        findings.push(...projectExamples(tree, r.doc, r.origins, r.components, { level: 'W' }).findings);
      n = { doc: r.doc, origins: r.origins, findings, views: r.components };
      normCache.set(key, n);
    }
    return n;
  };
  const lastRunnable = runnable.lastIndexOf(true);
  return list.map((opts, i) => {
    if (!runnable[i]) return empty(checked);
    const findings: Finding[] = [];
    if (opts.skipCheck) findings.push(...checked.filter((f) => !BLOCKING(f)));
    else findings.push(...checked);
    findings.push(...shared!.findings);
    // the last output takes the shared document itself; earlier ones work on copies
    let doc: Record<string, unknown>;
    let origins: OriginIndex;
    let views: Map<string, NormalizedComponent> | undefined;
    if (wantViews(opts)) {
      const n = normalized(opts);
      doc = clone(n.doc);
      origins = n.origins.copy();
      views = n.views;
      findings.push(...n.findings);
      if (!(opts.annotateViews ?? opts.allof === 'keep')) stripViewAnnotations(doc);
    } else {
      doc = i === lastRunnable ? shared!.doc : clone(shared!.doc);
      origins = i === lastRunnable ? shared!.origins : shared!.origins.copy();
    }
    // 6. compose
    let flattenedHierarchies: BundleResult['flattenedHierarchies'] = [];
    if (opts.allof === 'merge') {
      const c = compose(doc, origins);
      doc = c.value;
      origins = c.origins;
      flattenedHierarchies = c.flattenedHierarchies;
      for (const e of c.errors) {
        const primary = e.members[0] ?? origins.lookup(e.pointer);
        const exception = tree.manifest.lint.exceptions.find((x) => x.rule === 'BD-003' && primary && x.file === primary.file && (!x.pointer || x.pointer === primary.pointer));
        if (e.kind === 'unsupported' && exception) continue;
        findings.push(makeFinding({
          rule: e.kind === 'conflict' ? 'BD-001' : 'BD-003', level: 'E',
          ...(primary ? { file: primary.file, pointer: primary.pointer } : {}), identityPath: e.pointer,
          template: e.kind === 'conflict' ? 'allof-conflict' : 'merge-coverage',
          text: e.kind === 'conflict' ? `allOf members conflict at ${e.pointer}.` : `The pinned allof-merge cannot merge the composition at ${e.pointer}.`,
          actual: e.detail, related: e.members.slice(1).map((m) => ({ file: m.file, pointer: m.pointer, role: 'member' })),
        }));
      }
      for (const h of flattenedHierarchies) {
        const o = origins.lookup(pointerOf(['components', 'schemas', h.parent]));
        findings.push(makeFinding({ rule: 'BD-002', level: 'W', ...(o ? { file: o.file, pointer: o.pointer } : {}), identityPath: h.parent, template: 'hierarchy-flattened', text: `Discriminator hierarchy ${h.parent} was flattened (${h.children.join(', ')}); generators should use the allof keep output.`, actual: h }));
      }
    }
    // 7. post-process
    if (opts.removeUnusedAfterMerge) {
      const keep = new Set([...tree.schemaByFile.values()].filter((s) => s.category === 'export').map((s) => s.name));
      removeUnused(doc, keep);
    }
    doc = orderValue(doc, 'OpenAPI') as Record<string, unknown>;
    stripUserExtensions(doc, opts.stripExtensions ?? []);
    if (opts.skipCheck || opts.stampSource) {
      const info = (isPlainObject(doc.info) ? doc.info : (doc.info = {})) as Record<string, unknown>;
      if (opts.stampSource) info['x-aspec-source'] = `sha256:${digest}`;
      if (opts.skipCheck) info['x-aspec-unchecked'] = true;
      doc.info = orderValue(info, 'Info');
    }
    // 8. validate the output
    for (const p of validateOutput(doc)) findings.push(makeFinding({ rule: 'BD-004', level: 'E', template: 'output-invalid', text: `Bundled output is invalid: ${p}.`, actual: p }));
    const finalOrigins = pruneOrigins(origins, doc);
    const blocked = findings.some((f) => f.rule.startsWith('BD-') && f.level === 'E') || (!opts.skipCheck && findings.some(BLOCKING));
    const finalDoc = doc;
    let text: string | undefined;
    return {
      doc: finalDoc, origins: finalOrigins, findings: sortFindings(findings), blocked, sourceDigest: digest, flattenedHierarchies, ...(views ? { views } : {}),
      get text() { return (text ??= outputText(finalDoc, opts.format)); },
      sourceMap: (output: string) => buildSourceMap(tree, output, digest, finalOrigins, finalDoc),
    };
  });
}

/** `--verify`: bundle twice from the same snapshot and compare bytes (BD-005). */
export async function verifyBundle(tree: Tree, opts: BundleOptions): Promise<{ identical: boolean; findings: Finding[] }> {
  const a = await bundleTree(tree, opts);
  const b = await bundleTree(tree, opts);
  const identical = a.text === b.text && JSON.stringify(a.sourceMap('x')) === JSON.stringify(b.sourceMap('x'));
  return { identical, findings: identical ? [] : [makeFinding({ rule: 'BD-005', level: 'E', template: 'output-determinism', text: 'Two bundles of the same snapshot differ.' })] };
}
