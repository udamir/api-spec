/**
 * api-ref-bundler 1.x adapter (DD §6.13.2 step 3, §6.15 step 4; M-15). Track A3.
 *
 * - The resolver reads only from an in-memory snapshot (the caller loads files through the store with the boundary check).
 * - The reference graph is built once with `createBundler`; the bundle is emitted from it.
 * - Provenance: the bundler's source map (`outputPointer → { document, tokens }`) of every hoisted definition.
 * - Unresolvable references are the graph's error sites, mapped to RF-002 (RF-007 under `x-`) findings at the `$ref`
 *   site, with the reference chain rebuilt from the graph (the failing file, then each file that references it).
 */
import { createBundler, refErrorMessage, type ReferenceGraph, type Site } from 'api-ref-bundler';
import { posix } from 'node:path';
import { clone, isPlainObject, parsePointer, pointerOf } from '../util/canon.ts';
import { makeFinding, type Finding } from '../report/types.ts';
import { assemble } from '../assemble/assemble.ts';
import type { Tree } from '../layout/tree.ts';
import type { BundleFn, Obj } from './types.ts';

export interface SourceLoc { file: string; pointer: string }

export interface BundleOutcome {
  doc: Obj;
  provenance: Map<string, SourceLoc>;
  findings: Finding[];
  ms: number;
  /** files the resolver was asked for, in order */
  reads: string[];
}

export interface BundleOptions {
  bundler?: BundleFn;
  /** bundler crawl rules; `{}` disables hoisting (every external reference is inlined) */
  rules?: object;
}

/** The files a failing reference site was reached through: its own file, then each file that references it, upwards. */
function referenceChain(site: Site): SourceLoc[] {
  const chain: SourceLoc[] = [{ file: site.document, pointer: pointerOf(site.tokens) }];
  const seen = new Set<Site>([site]);
  let owner = site.owner;
  while (owner) {
    const by = owner.sites.find((x) => !seen.has(x));
    if (!by) break;
    seen.add(by);
    chain.push({ file: by.document, pointer: pointerOf(by.tokens) });
    owner = by.owner;
  }
  return chain;
}

function errorFindings(graph: ReferenceGraph): Finding[] {
  const findings: Finding[] = [];
  for (const site of graph.sites) {
    if (!site.error) continue;
    const chain = referenceChain(site);
    const src = chain[0]!;
    const aux = site.tokens.some((t) => t.startsWith('x-'));
    const message = refErrorMessage(site.error);
    findings.push(makeFinding({
      rule: aux ? 'RF-007' : 'RF-002', level: aux ? 'W' : 'E', file: src.file, pointer: src.pointer,
      template: 'reference-target-missing', text: `Reference target does not exist: ${site.ref}.`,
      actual: message, related: chain.map((c) => ({ file: c.file, pointer: c.pointer, role: 'reference-chain' })),
      identityPath: `${src.file}#${src.pointer}`,
    }));
  }
  return findings;
}

/** Bundle `entry` from an in-memory file map. Values are cloned before they are handed to the bundler. */
export async function bundleFiles(entry: string, files: Map<string, unknown>, o: BundleOptions = {}): Promise<BundleOutcome> {
  const t0 = performance.now();
  const provenance = new Map<string, SourceLoc>();
  const reads: string[] = [];
  const resolver = async (p: string): Promise<object> => {
    reads.push(p);
    const v = files.get(p);
    if (v === undefined) throw new Error(`not in snapshot: ${p}`);
    return (typeof v === 'string' ? v : clone(v)) as object;
  };
  const opts = o.rules ? { rules: o.rules as never } : {};
  const bundler = await createBundler(entry, resolver, opts);
  for (const [out, loc] of bundler.sourceMap) {
    const ptr = pointerOf(parsePointer(out));
    if (!provenance.has(ptr)) provenance.set(ptr, { file: loc.document, pointer: pointerOf(loc.tokens) });
  }
  // an injected bundler (tests) replaces the emit step only; provenance and errors come from the same graph
  const doc = (o.bundler ? await o.bundler(entry, resolver, opts) : bundler.bundle(opts)) as Obj;
  return { doc, provenance, findings: errorFindings(bundler.graph), ms: performance.now() - t0, reads };
}

/**
 * Bundle example inlining for a tree (DD §6.15 step 4): assemble with example `$ref`s kept, then inline every external
 * (file) reference with api-ref-bundler, keeping internal `#/components/...` references. Missing example files → RF-002.
 */
export async function bundleTreeExamples(tree: Tree, o: BundleOptions = {}): Promise<BundleOutcome & { rootPath: string }> {
  const a = assemble(tree, { keepExampleRefs: true });
  const rootPath = tree.repo('openapi.yaml');
  const files = new Map<string, unknown>();
  files.set(rootPath, a.doc);
  for (const f of tree.files.values()) if (f.value !== undefined && f.path !== rootPath) files.set(f.path, f.value);
  const out = await bundleFiles(rootPath, files, { ...o, rules: o.rules ?? {} });
  return { ...out, rootPath };
}

/** Relative reference from one file to another (posix, with a leading `./`). */
export function relRef(fromFile: string, toFile: string): string {
  let r = posix.relative(posix.dirname(fromFile), toFile);
  if (!r.startsWith('.')) r = './' + r;
  return r;
}

export function isRemote(p: string): boolean {
  return /^https?:\/\//i.test(p);
}

/** All `$ref` strings of a value with their JSON paths. */
export function collectAllRefs(v: unknown, path: (string | number)[] = [], out: { ref: string; path: (string | number)[] }[] = []): { ref: string; path: (string | number)[] }[] {
  if (Array.isArray(v)) v.forEach((x, i) => collectAllRefs(x, [...path, i], out));
  else if (isPlainObject(v)) {
    if (typeof v.$ref === 'string') out.push({ ref: v.$ref, path });
    for (const [k, x] of Object.entries(v)) if (k !== '$ref') collectAllRefs(x, [...path, k], out);
  }
  return out;
}
