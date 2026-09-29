/**
 * Example placement (HLD §2.6 EX-001 scope, §3.4 example file names, DD §6.13.6 step 3; M-31). Track A3.
 *
 * - Example Object map entries in `operation.yaml` (media type, parameter, header) move to `examples/<slot>.<media>.<name>.yaml`.
 * - The singular media-type / parameter `example` stays inline (decision 2).
 * - Schema `examples` in operation-local schema files become `x-apispectree-examples` bindings, one file per value.
 * - Shared and export schemas keep `examples` inline.
 */
import { encodeName } from '../layout/encode.ts';
import { shorten } from '../layout/naming.ts';
import { isPlainObject } from '../util/canon.ts';
import type { Seg } from './walk.ts';
import type { Obj } from './types.ts';

/** Slot and media of an Example map at `path` (the path of the `examples` key) inside an Operation Object. */
export function exampleSlot(op: Obj, path: Seg[], cbIdAt: (prefix: Seg[]) => string | undefined): { slot: string; media?: string } | undefined {
  const s = path.map(String);
  if (s[0] === 'callbacks' && s.length > 4) {
    const cbOp = (((op.callbacks as Obj)?.[s[1]!] as Obj)?.[s[2]!] as Obj)?.[s[3]!];
    const inner = exampleSlot(isPlainObject(cbOp) ? cbOp : {}, path.slice(4), () => undefined);
    const id = cbIdAt(path.slice(0, 4)) ?? s[1]!;
    return inner ? { slot: `callback-${id}-${inner.slot}`, ...(inner.media ? { media: inner.media } : {}) } : undefined;
  }
  if (s[0] === 'requestBody' && s[1] === 'content' && s[3] === 'examples') return { slot: 'request', media: s[2]! };
  if (s[0] === 'responses' && s[2] === 'content' && s[4] === 'examples') return { slot: `response-${s[1]}`, media: s[3]! };
  if (s[0] === 'responses' && s[2] === 'headers') {
    const base = `header-${s[1]}-${s[3]}`;
    if (s[4] === 'examples') return { slot: base };
    if (s[4] === 'content' && s[6] === 'examples') return { slot: base, media: s[5]! };
  }
  if (s[0] === 'parameters') {
    const p = (op.parameters as unknown[] | undefined)?.[Number(s[1])];
    const base = isPlainObject(p) ? `param-${String(p.in)}-${String(p.name)}` : `param-${s[1]}`;
    if (s[2] === 'examples') return { slot: base };
    if (s[2] === 'content' && s[4] === 'examples') return { slot: base, media: s[3]! };
  }
  return undefined;
}

/** `<slot>.<media>.<name>.yaml` (or `<slot>.<name>.yaml` without a media type), unique after ASCII case folding. */
export function exampleFile(slot: string, media: string | undefined, name: string, taken: Set<string>): string {
  const parts = [slot, ...(media !== undefined ? [media.toLowerCase().split(';')[0]!.trim().replace(/[^a-z0-9-]/g, '-')] : []), name].map((p) => encodeName(p, 'examplePart'));
  let base = parts.join('.');
  base = shorten([base]).name;
  let candidate = `${base}.yaml`;
  let n = 2;
  while (taken.has(candidate.toLowerCase())) candidate = `${base}-${n++}.yaml`;
  taken.add(candidate.toLowerCase());
  return candidate;
}
