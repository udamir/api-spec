import { codePointCompare, getAt, parsePointer, pointerOf } from '../util/canon.ts';
import { OriginIndex, rangeOfPointer, type NodeOrigin } from '../assemble/assemble.ts';
import type { Tree } from '../layout/tree.ts';
import type { Range } from '../yaml/parse.ts';

/** Source map file (HLD Appendix D). */
export interface SourceMap {
  version: 1;
  output: string;
  sourceDigest: string;
  mappings: Record<string, { file: string; pointer: string; range?: Range; role: NodeOrigin['role'] }[]>;
}

function sameOrigins(a: NodeOrigin[] | undefined, b: NodeOrigin[] | undefined): boolean {
  if (!a || !b || a.length !== b.length) return false;
  return a.every((x, i) => x.file === b[i]!.file && x.pointer === b[i]!.pointer && x.role === b[i]!.role);
}

/**
 * Keep only entries whose pointer exists in `doc` and whose origin differs from what the nearest listed ancestor
 * would give (HLD Appendix D: "a pointer is listed only when its origin differs from its parent's").
 */
export function pruneOrigins(origins: OriginIndex, doc: unknown): OriginIndex {
  const out = new OriginIndex();
  const entries = origins.entries().sort((a, b) => parsePointer(a[0]).length - parsePointer(b[0]).length || codePointCompare(a[0], b[0]));
  for (const [ptr, os] of entries) {
    const segs = parsePointer(ptr);
    if (segs.length && getAt(doc, segs) === undefined) continue;
    const inherited = segs.length ? out.lookupAll(ptr) : undefined;
    if (sameOrigins(inherited, os)) continue;
    out.set(ptr, os);
  }
  return out;
}

export function buildSourceMap(tree: Tree, output: string, sourceDigest: string, origins: OriginIndex, doc: unknown): SourceMap {
  const pruned = pruneOrigins(origins, doc);
  const mappings: SourceMap['mappings'] = {};
  const rangeCache = new Map<string, Range | undefined>();
  for (const [ptr, os] of pruned.entries()) {
    mappings[ptr] = os.map((o) => {
      const key = `${o.file}\0${o.pointer}`;
      if (!rangeCache.has(key)) rangeCache.set(key, rangeOfPointer(tree, o.file, o.pointer));
      const range = rangeCache.get(key);
      return { file: o.file, pointer: o.pointer, ...(range ? { range } : {}), role: o.role };
    });
  }
  return { version: 1, output, sourceDigest: `sha256:${sourceDigest}`, mappings };
}

/** Consumer-side lookup in a written source map: nearest listed ancestor plus the remaining segments. */
export function lookupSourceMap(map: SourceMap, pointer: string): { file: string; pointer: string; role: string } | undefined {
  const segs = parsePointer(pointer);
  for (let i = segs.length; i >= 0; i--) {
    const o = map.mappings[pointerOf(segs.slice(0, i))];
    if (o?.length) return { file: o[0]!.file, pointer: o[0]!.pointer + pointerOf(segs.slice(i)), role: o[0]!.role };
  }
  return undefined;
}
