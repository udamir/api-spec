/**
 * Conflict block serialization (DD §6.14.7, M-50).
 *
 * Inputs are the canonical texts of the auto result with every open conflict at `current`, at `base` and at
 * `incoming`. Each conflict's block is the smallest map entry or sequence element (with its comment lines) that
 * contains the conflict node in the `current` text; overlapping or adjacent blocks form one region; each region is
 * written diff3-style with marker size `%L`. The composition is verified: taking any side textually must reproduce
 * that side's canonical text byte for byte; a region that fails is enlarged to the enclosing entry (the fallback of
 * the task spec), up to the whole file.
 */
import type { Node } from 'yaml';
import { parseYaml } from '../yaml/parse.ts';
import { childDesc, elemDesc, elementIds, kindOf, rootDesc, walkAst, type Desc } from './model.ts';
import { fastParse } from './fastyaml.ts';
import { splitHeader } from '../yaml/header.ts';
import { joinElement, joinKey } from '../oas/context.ts';
import { isPlainObject } from '../util/canon.ts';

export interface EntryRange { start: number; end: number; element: boolean }
export interface EntryMap { ranges: Map<string, EntryRange>; parent: Map<string, string>; headerLines: number; lines: string[] }

/** 0-based line ranges of every entry of a canonical text, keyed by identity path; '' is the body, '#header' the header block. */
export function entryMap(text: string, rootCtx: string): EntryMap {
  const lines = text.split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  const fast = fastEntryMap(text, rootCtx, lines);
  if (fast) return fast;
  const parsed = parseYaml(text);
  const off = parsed.lineOffset;
  const ranges = new Map<string, EntryRange>();
  const parent = new Map<string, string>();
  const children = new Map<string, string[]>();
  const lineOf = (pos: number) => parsed.lineCounter.linePos(pos).line - 1 + off;
  const indent = (l: string) => l.length - l.trimStart().length;
  walkAst(parsed.doc, rootCtx, ({ path, parent: par, node, pair, element }) => {
    const n = (pair ? pair.key : node) as Node | null;
    const pos = n?.range?.[0] ?? (node as Node | null)?.range?.[0];
    if (pos === undefined) return;
    let s = lineOf(pos);
    const ind = indent(lines[s] ?? '');
    while (s - 1 >= off && /^\s*#/.test(lines[s - 1]!) && indent(lines[s - 1]!) === ind) s--;
    ranges.set(path, { start: s, end: s, element });
    parent.set(path, par);
    children.set(par, [...(children.get(par) ?? []), path]);
  });
  ranges.set('', { start: off, end: lines.length - 1, element: false });
  ranges.set('#header', { start: 0, end: off - 1, element: false });
  const assign = (p: string, end: number) => {
    const kids = (children.get(p) ?? []).slice().sort((a, b) => ranges.get(a)!.start - ranges.get(b)!.start);
    kids.forEach((k, idx) => {
      const r = ranges.get(k)!;
      const next = kids[idx + 1];
      r.end = Math.max(r.start, next ? ranges.get(next)!.start - 1 : end);
      assign(k, r.end);
    });
  };
  assign('', lines.length - 1);
  return { ranges, parent, headerLines: off, lines };
}

/** Entry map from the fast canonical parser (no comments in the subset, so no comment-before extension). */
function fastEntryMap(text: string, rootCtx: string, lines: string[]): EntryMap | undefined {
  const { header, body } = splitHeader(text);
  const off = header.lineCount;
  const f = fastParse(body, off);
  if (!f) return undefined;
  const ranges = new Map<string, EntryRange>();
  const parent = new Map<string, string>();
  const children = new Map<string, string[]>();
  const walk = (v: unknown, d: Desc, path: string) => {
    const { ctx } = kindOf(d, v);
    const pm = v && typeof v === 'object' ? f.pos.get(v as object) : undefined;
    const add = (p: string, line: number | undefined, element: boolean) => {
      if (line === undefined) return;
      ranges.set(p, { start: line, end: line, element });
      parent.set(p, path);
      children.set(path, [...(children.get(path) ?? []), p]);
    };
    if (Array.isArray(v)) {
      const ids = elementIds(ctx, d.key, v);
      v.forEach((el, k) => { const p = joinElement(path, ids[k]!); add(p, pm?.get(k), true); walk(el, elemDesc(ctx), p); });
    } else if (isPlainObject(v)) {
      for (const [k, x] of Object.entries(v)) { const p = joinKey(path, k); add(p, pm?.get(k), false); walk(x, childDesc(ctx, k), p); }
    }
  };
  if (f.value !== undefined) walk(f.value, rootDesc(rootCtx), '');
  ranges.set('', { start: off, end: lines.length - 1, element: false });
  ranges.set('#header', { start: 0, end: off - 1, element: false });
  const assign = (p: string, end: number) => {
    const kids = (children.get(p) ?? []).slice().sort((a, b) => ranges.get(a)!.start - ranges.get(b)!.start);
    kids.forEach((k, idx) => {
      const r = ranges.get(k)!;
      const next = kids[idx + 1];
      r.end = Math.max(r.start, next ? ranges.get(next)!.start - 1 : end);
      assign(k, r.end);
    });
  };
  assign('', lines.length - 1);
  return { ranges, parent, headerLines: off, lines };
}

export interface RenderInput { current: string; base: string; incoming: string }
export interface RenderedRegion { anchors: string[]; lines: { start: number; end: number }; bothGivesDuplicateKey: boolean }

type SideName = 'current' | 'base' | 'incoming';
interface Region { start: number; end: number; anchors: Set<string> }

export function renderConflicts(texts: RenderInput, rootCtx: string, conflicts: { id: string; anchor: string }[], L = 7, labels: { current?: string; base?: string; incoming?: string } = {}): { text: string; byConflict: Map<string, RenderedRegion>; enlarged: number } {
  const maps: Record<SideName, EntryMap> = { current: entryMap(texts.current, rootCtx), base: entryMap(texts.base, rootCtx), incoming: entryMap(texts.incoming, rootCtx) };
  const parentOf = (p: string): string | undefined => {
    if (p === '' || p === '#header') return undefined;
    for (const s of ['current', 'base', 'incoming'] as SideName[]) { const x = maps[s].parent.get(p); if (x !== undefined) return x; }
    // unknown path (never serialized): climb textually
    const k = p.lastIndexOf('/');
    return k < 0 ? '' : p.slice(0, k);
  };
  const cur = maps.current;
  const present = (s: SideName, a: string) => a === '#header' ? maps[s].headerLines > 0 : maps[s].ranges.has(a);
  // conflict → anchor present in current
  const anchorOf = new Map<string, string>();
  for (const c of conflicts) {
    let a: string | undefined = c.anchor;
    while (a !== undefined && a !== '#header' && !cur.ranges.has(a)) a = parentOf(a);
    anchorOf.set(c.id, a ?? '');
  }
  let enlarged = 0;
  for (let iter = 0; iter < 500; iter++) {
    const regions = buildRegions([...new Set(anchorOf.values())], cur);
    const out = compose(regions, maps, present);
    const bad = (['base', 'incoming'] as SideName[]).map((s) => ({ s, at: firstDiff(out.take[s], maps[s].lines) })).filter((x) => x.at >= 0);
    if (!bad.length) {
      const byConflict = new Map<string, RenderedRegion>();
      for (const c of conflicts) {
        const a = anchorOf.get(c.id)!;
        const ri = regions.findIndex((r) => r.anchors.has(a));
        const reg = regions[ri]!;
        const dup = a !== '' && a !== '#header' && !(cur.ranges.get(a)?.element ?? true) && present('incoming', a) && !a.endsWith(']');
        byConflict.set(c.id, { anchors: [...reg.anchors].sort(), lines: out.spans[ri]!, bothGivesDuplicateKey: dup });
      }
      return { text: markers(regions, maps, present, L, labels), byConflict, enlarged };
    }
    // enlarge the region that contains (or precedes) the first differing line of the composed side
    const first = bad.sort((x, y) => x.at - y.at)[0]!;
    const spans = out.takeSpans[first.s];
    let ri = spans.findIndex((sp) => first.at >= sp.start && first.at <= sp.end + 1);
    if (ri < 0) { ri = 0; for (let k = 0; k < spans.length; k++) if (spans[k]!.start <= first.at) ri = k; }
    const reg = regions[ri]!;
    let changed = false;
    for (const [id, a] of anchorOf) {
      if (!reg.anchors.has(a)) continue;
      let up = parentOf(a);
      if (a === '#header') up = '';
      while (up !== undefined && up !== '#header' && !cur.ranges.has(up)) up = parentOf(up);
      if (up === undefined) { anchorOf.set(id, '\u0000file'); changed = true; continue; }
      anchorOf.set(id, up);
      changed = true;
    }
    enlarged++;
    if (!changed) break;
  }
  // whole-file fallback (always valid)
  const whole: Region = { start: 0, end: cur.lines.length - 1, anchors: new Set(['\u0000file']) };
  const fm: Record<SideName, EntryMap> = maps;
  const presentAll = () => true;
  for (const s of ['current', 'base', 'incoming'] as SideName[]) fm[s].ranges.set('\u0000file', { start: 0, end: fm[s].lines.length - 1, element: false });
  const out = compose([whole], fm, presentAll);
  const byConflict = new Map<string, RenderedRegion>();
  for (const c of conflicts) byConflict.set(c.id, { anchors: ['\u0000file'], lines: out.spans[0]!, bothGivesDuplicateKey: false });
  return { text: markers([whole], fm, presentAll, L, labels), byConflict, enlarged: enlarged + 1 };
}

function rangeIn(m: EntryMap, a: string): { start: number; end: number } | undefined {
  if (a === '#header') return m.headerLines > 0 ? { start: 0, end: m.headerLines - 1 } : undefined;
  const r = m.ranges.get(a);
  return r ? { start: r.start, end: r.end } : undefined;
}

function buildRegions(anchors: string[], cur: EntryMap): Region[] {
  const rs: Region[] = anchors.map((a) => {
    if (a === '\u0000file') return { start: 0, end: cur.lines.length - 1, anchors: new Set([a]) };
    const r = rangeIn(cur, a) ?? { start: 0, end: -1 };
    return { start: r.start, end: r.end, anchors: new Set([a]) };
  });
  rs.sort((x, y) => x.start - y.start || y.end - x.end);
  const out: Region[] = [];
  for (const r of rs) {
    const last = out[out.length - 1];
    if (last && r.start <= last.end + 1) {
      last.end = Math.max(last.end, r.end);
      for (const a of r.anchors) last.anchors.add(a);
    } else out.push({ start: r.start, end: r.end, anchors: new Set(r.anchors) });
  }
  return out;
}

function variant(reg: Region, m: EntryMap, s: SideName, present: (s: SideName, a: string) => boolean, maps: Record<SideName, EntryMap>): string[] {
  if (s === 'current') return maps.current.lines.slice(reg.start, reg.end + 1);
  let lo = Infinity;
  let hi = -Infinity;
  for (const a of reg.anchors) {
    if (a === '\u0000file') { lo = 0; hi = m.lines.length - 1; continue; }
    if (!present(s, a)) continue;
    const r = rangeIn(m, a);
    if (!r) continue;
    lo = Math.min(lo, r.start);
    hi = Math.max(hi, r.end);
  }
  return lo === Infinity ? [] : m.lines.slice(lo, hi + 1);
}

function compose(regions: Region[], maps: Record<SideName, EntryMap>, present: (s: SideName, a: string) => boolean) {
  const cur = maps.current.lines;
  const take: Record<SideName, string[]> = { current: [], base: [], incoming: [] };
  const takeSpans: Record<SideName, { start: number; end: number }[]> = { current: [], base: [], incoming: [] };
  const spans: { start: number; end: number }[] = [];
  let outLen = 0;
  let pos = 0;
  for (const reg of regions) {
    const pre = cur.slice(pos, reg.start);
    const vs = { current: variant(reg, maps.current, 'current', present, maps), base: variant(reg, maps.base, 'base', present, maps), incoming: variant(reg, maps.incoming, 'incoming', present, maps) };
    for (const s of ['current', 'base', 'incoming'] as SideName[]) {
      take[s].push(...pre);
      takeSpans[s].push({ start: take[s].length, end: take[s].length + vs[s].length - 1 });
      take[s].push(...vs[s]);
    }
    outLen += pre.length;
    const n = 4 + vs.current.length + vs.base.length + vs.incoming.length;
    spans.push({ start: outLen + 1, end: outLen + n });
    outLen += n;
    pos = reg.end + 1;
  }
  const rest = cur.slice(pos);
  for (const s of ['current', 'base', 'incoming'] as SideName[]) take[s].push(...rest);
  return { take, takeSpans, spans };
}

function markers(regions: Region[], maps: Record<SideName, EntryMap>, present: (s: SideName, a: string) => boolean, L: number, labels: { current?: string; base?: string; incoming?: string }): string {
  const cur = maps.current.lines;
  const out: string[] = [];
  let pos = 0;
  for (const reg of regions) {
    out.push(...cur.slice(pos, reg.start));
    out.push(`${'<'.repeat(L)} ${labels.current ?? 'current'}`, ...variant(reg, maps.current, 'current', present, maps));
    out.push(`${'|'.repeat(L)} ${labels.base ?? 'base'}`, ...variant(reg, maps.base, 'base', present, maps));
    out.push('='.repeat(L), ...variant(reg, maps.incoming, 'incoming', present, maps));
    out.push(`${'>'.repeat(L)} ${labels.incoming ?? 'incoming'}`);
    pos = reg.end + 1;
  }
  out.push(...cur.slice(pos));
  return out.join('\n') + '\n';
}

function firstDiff(a: string[], b: string[]): number {
  const n = Math.max(a.length, b.length);
  for (let k = 0; k < n; k++) if (a[k] !== b[k]) return k;
  return -1;
}

/** Take one side of every marker region textually (TC-E19-09); `both` concatenates current then incoming. */
export function takeSide(text: string, side: 'current' | 'base' | 'incoming' | 'both'): string {
  const lines = text.split('\n');
  const out: string[] = [];
  let state: 'out' | 'current' | 'base' | 'incoming' = 'out';
  for (const l of lines) {
    if (/^<{7,} /.test(l) || /^<{7,}$/.test(l)) { state = 'current'; continue; }
    if (state !== 'out' && (/^\|{7,}( |$)/.test(l))) { state = 'base'; continue; }
    if (state !== 'out' && /^={7,}$/.test(l)) { state = 'incoming'; continue; }
    if (state !== 'out' && (/^>{7,} /.test(l) || /^>{7,}$/.test(l))) { state = 'out'; continue; }
    if (state === 'out' || state === side || (side === 'both' && (state === 'current' || state === 'incoming'))) out.push(l);
  }
  return out.join('\n');
}


/**
 * Fast path (E-20 latency): serialize only the conflict blocks of the base and incoming variants instead of the whole
 * documents. Each block is serialized standalone (`{key: value}` in its parent's context, or `[element]`) and indented to
 * the block's column. Only used when every region has one anchor below the root, the file has no comments, and the
 * composition is verified by re-parsing each taken side and comparing it with that side's auto-result value.
 * Returns undefined when the fast path does not apply; the caller then uses `renderConflicts` on full texts.
 */
export function renderConflictsFast(
  current: string,
  values: { base: unknown; incoming: unknown },
  rootCtx: string,
  conflicts: { id: string; anchor: string }[],
  fragment: (side: 'base' | 'incoming', anchor: string) => string[] | undefined | null,
  verify: (side: 'base' | 'incoming', text: string) => boolean,
  L = 7,
  labels: { current?: string; base?: string; incoming?: string } = {},
): { text: string; byConflict: Map<string, RenderedRegion>; enlarged: number } | undefined {
  const cur = entryMap(current, rootCtx);
  const anchorOf = new Map<string, string>();
  for (const c of conflicts) {
    let a: string | undefined = c.anchor;
    if (a === '#header') return undefined;
    while (a !== undefined && a !== '' && !cur.ranges.has(a)) a = parentOfPath(a);
    if (a === undefined || a === '') return undefined;
    anchorOf.set(c.id, a);
  }
  const regions = buildRegions([...new Set(anchorOf.values())], cur);
  if (regions.some((r) => r.anchors.size !== 1)) return undefined;
  const frag: Record<'base' | 'incoming', string[][]> = { base: [], incoming: [] };
  for (const reg of regions) {
    const a = [...reg.anchors][0]!;
    const r = cur.ranges.get(a)!;
    const first = cur.lines[r.start]!;
    const ind = first.length - first.trimStart().length;
    if (!r.element && first.trimStart().startsWith('- ')) return undefined; // first key on a dash line
    for (const s of ['base', 'incoming'] as const) {
      const f = fragment(s, a);
      if (f === null) return undefined;
      frag[s].push((f ?? []).map((l) => (l === '' ? '' : ' '.repeat(ind) + l)));
    }
  }
  const takes: Record<'base' | 'incoming', string[]> = { base: [], incoming: [] };
  const out: string[] = [];
  const byRegion: { start: number; end: number }[] = [];
  let pos = 0;
  regions.forEach((reg, k) => {
    const pre = cur.lines.slice(pos, reg.start);
    const cv = cur.lines.slice(reg.start, reg.end + 1);
    out.push(...pre);
    const start = out.length + 1;
    out.push(`${'<'.repeat(L)} ${labels.current ?? 'current'}`, ...cv, `${'|'.repeat(L)} ${labels.base ?? 'base'}`, ...frag.base[k]!, '='.repeat(L), ...frag.incoming[k]!, `${'>'.repeat(L)} ${labels.incoming ?? 'incoming'}`);
    byRegion.push({ start, end: out.length });
    for (const s of ['base', 'incoming'] as const) takes[s].push(...pre, ...frag[s][k]!);
    pos = reg.end + 1;
  });
  const rest = cur.lines.slice(pos);
  out.push(...rest);
  for (const s of ['base', 'incoming'] as const) {
    takes[s].push(...rest);
    if (!verify(s, takes[s].join('\n') + '\n')) return undefined;
  }
  void values;
  const byConflict = new Map<string, RenderedRegion>();
  for (const c of conflicts) {
    const a = anchorOf.get(c.id)!;
    const k = regions.findIndex((r) => r.anchors.has(a));
    const range = cur.ranges.get(a)!;
    byConflict.set(c.id, { anchors: [a], lines: byRegion[k]!, bothGivesDuplicateKey: !range.element && frag.incoming[k]!.length > 0 });
  }
  return { text: out.join('\n') + '\n', byConflict, enlarged: 0 };
}

function parentOfPath(p: string): string | undefined {
  if (p === '') return undefined;
  if (p.endsWith(']')) {
    let depth = 0;
    for (let k = p.length - 1; k >= 0; k--) {
      if (p[k] === ']') depth++;
      else if (p[k] === '[') { depth--; if (depth === 0) return p.slice(0, k); }
    }
    return '';
  }
  const s = p.lastIndexOf('/');
  return s < 0 ? '' : p.slice(0, s);
}
