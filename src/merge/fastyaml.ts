/**
 * Fast path parser for the canonical block-YAML subset written by the canonical serializer (E-20 latency).
 *
 * The merge driver parses three versions of a file per invocation, and the yaml library dominates the driver's
 * cold-start latency (≈50 ms per 2,000-line file before the JIT warms up). Tree files are canonical, so the driver
 * first tries this line-based parser. It returns `undefined` ("bail out") on anything outside the subset — comments,
 * flow collections other than `{}`/`[]`, anchors, aliases, tags, folded scalars, multi-line quoted scalars,
 * indentation indicators, tabs, duplicate keys, non-finite numbers, document markers — and the caller then uses the
 * strict yaml-library parse, which also produces the IN-00x diagnostics. Agreement with the yaml library on the
 * subset is checked by a property test (poc/E-20, TC-E20-17a).
 */

export interface FastParse {
  value: unknown;
  /** start line (0-based, relative to the parsed text) of every map entry / sequence element, per container */
  pos: Map<object, Map<string | number, number>>;
}

class Bail extends Error {}
const bail = (): never => { throw new Bail(); };

const NULL_RE = /^(?:~|null|Null|NULL)$/;
const TRUE_RE = /^(?:true|True|TRUE)$/;
const FALSE_RE = /^(?:false|False|FALSE)$/;
const INT_RE = /^[-+]?[0-9]+$/;
const OCT_RE = /^0o[0-7]+$/;
const HEX_RE = /^0x[0-9a-fA-F]+$/;
const FLOAT_RE = /^[-+]?(?:\.[0-9]+|[0-9]+(?:\.[0-9]*)?)(?:[eE][-+]?[0-9]+)?$/;

function plainScalar(s: string): unknown {
  const c0 = s.charCodeAt(0);
  // fast path: starts with a letter that cannot begin null/bool/number → plain string checks only
  const letter = (c0 >= 65 && c0 <= 90) || (c0 >= 97 && c0 <= 122) || c0 === 95 || c0 === 36;
  if (letter && c0 !== 110 && c0 !== 78 && c0 !== 116 && c0 !== 84 && c0 !== 102 && c0 !== 70) {
    if (s.includes(': ') || s.includes(' #') || s.endsWith(':') || s.endsWith(' ')) bail();
    return s;
  }
  if (s === '' || NULL_RE.test(s)) return null;
  if (TRUE_RE.test(s)) return true;
  if (FALSE_RE.test(s)) return false;
  if (INT_RE.test(s)) {
    const n = Number(s);
    if (!Number.isSafeInteger(n)) bail();
    return n;
  }
  if (OCT_RE.test(s)) return parseInt(s.slice(2), 8);
  if (HEX_RE.test(s)) return parseInt(s.slice(2), 16);
  if (FLOAT_RE.test(s)) {
    const n = Number(s);
    if (!Number.isFinite(n)) bail();
    return n;
  }
  if (/^[-+]?\.(?:inf|Inf|INF|nan|NaN|NAN)$/.test(s)) bail();
  // plain scalars in the subset never start with an indicator nor contain ": " or " #"
  if (/^[-?:,[\]{}#&*!|>'"%@`]/.test(s) && !/^[-?:][^\s]/.test(s)) bail();
  if (s.includes(': ') || s.includes(' #') || s.endsWith(':') || s !== s.trim()) bail();
  return s;
}

const ESC: Record<string, string> = { '0': '\0', a: '\x07', b: '\b', t: '\t', '\t': '\t', n: '\n', v: '\v', f: '\f', r: '\r', e: '\x1b', ' ': ' ', '"': '"', '/': '/', '\\': '\\', N: '\x85', _: '\u00a0', L: '\u2028', P: '\u2029' };

/** Double-quoted scalar starting at s[0] === '"'; returns [value, rest]. */
function dq(s: string): [string, string] {
  let out = '';
  let i = 1;
  for (;;) {
    if (i >= s.length) bail();
    const ch = s[i]!;
    if (ch === '"') return [out, s.slice(i + 1)];
    if (ch === '\\') {
      const e = s[i + 1];
      if (e === undefined) bail();
      if (e === 'x' || e === 'u' || e === 'U') {
        const n = e === 'x' ? 2 : e === 'u' ? 4 : 8;
        const hex = s.slice(i + 2, i + 2 + n);
        if (!/^[0-9a-fA-F]+$/.test(hex) || hex.length !== n) bail();
        out += String.fromCodePoint(parseInt(hex, 16));
        i += 2 + n;
        continue;
      }
      const r = ESC[e!];
      if (r === undefined) bail();
      out += r;
      i += 2;
      continue;
    }
    out += ch;
    i++;
  }
}

function sq(s: string): [string, string] {
  let out = '';
  let i = 1;
  for (;;) {
    if (i >= s.length) bail();
    const ch = s[i]!;
    if (ch === "'") {
      if (s[i + 1] === "'") { out += "'"; i += 2; continue; }
      return [out, s.slice(i + 1)];
    }
    out += ch;
    i++;
  }
}

/** Inline value (after "key: " or "- "). */
function inlineScalar(s: string): unknown {
  if (s === '{}') return {};
  if (s === '[]') return [];
  if (s[0] === '"') { const [v, rest] = dq(s); if (rest.trim() !== '') bail(); return v; }
  if (s[0] === "'") { const [v, rest] = sq(s); if (rest.trim() !== '') bail(); return v; }
  if (s[0] === '{' || s[0] === '[' || s[0] === '&' || s[0] === '*' || s[0] === '!' || s[0] === '>' || s[0] === '|') bail();
  return plainScalar(s);
}

function keyToken(s: string): [string, string] | undefined {
  // returns [key, restAfterColon]
  if (s[0] === '"') {
    const [k, rest] = dq(s);
    if (rest === ':' ) return [k, ''];
    if (rest.startsWith(': ')) return [k, rest.slice(2)];
    return bail();
  }
  if (s[0] === "'") {
    const [k, rest] = sq(s);
    if (rest === ':') return [k, ''];
    if (rest.startsWith(': ')) return [k, rest.slice(2)];
    return bail();
  }
  if (s[0] === '?' && (s[1] === ' ' || s.length === 1)) bail();
  let idx = s.indexOf(': ');
  let rest: string;
  if (idx < 0) {
    if (!s.endsWith(':')) return undefined;
    idx = s.length - 1;
    rest = '';
  } else rest = s.slice(idx + 2);
  const raw = s.slice(0, idx);
  if (raw === '' || raw.includes(' #') || raw !== raw.trim() || /^[-[\]{},#&*!|>'"%@`]/.test(raw) && !/^-[^\s]/.test(raw)) bail();
  const v = plainScalar(raw);
  return [typeof v === 'string' ? v : String(v), rest];
}

const indentOf = (l: string) => { let i = 0; while (i < l.length && l.charCodeAt(i) === 32) i++; return i; };

export function fastParse(text: string, lineOffset = 0, positions = true): FastParse | undefined {
  const lines = text.split('\n');
  if (lines.length && lines[lines.length - 1] === '') lines.pop();
  for (const l of lines) if (l.includes('\t') || l.includes('\r')) return undefined;
  const pos = new Map<object, Map<string | number, number>>();
  let i = 0;
  const skipBlank = () => { while (i < lines.length && lines[i]!.trim() === '') i++; };
  const setPos = (o: object, k: string | number, line: number) => {
    if (!positions) return;
    let m = pos.get(o);
    if (!m) { m = new Map(); pos.set(o, m); }
    m.set(k, line + lineOffset);
  };

  const blockScalar = (header: string, parentIndent: number): string => {
    const m = /^\|([-+]?)$/.exec(header);
    if (!m) bail();
    const chomp = m![1];
    const start = i;
    let end = i;
    while (end < lines.length && (lines[end]!.trim() === '' || indentOf(lines[end]!) > parentIndent)) end++;
    const block = lines.slice(start, end);
    i = end;
    let ci = -1;
    for (const l of block) if (l.trim() !== '') { ci = indentOf(l); break; }
    // leading empty lines with more spaces than the content indentation are an error case in YAML → bail
    const content: string[] = [];
    for (const l of block) {
      if (l.trim() === '') { if (ci >= 0 && l.length > ci) bail(); content.push(''); continue; }
      if (indentOf(l) < ci) bail();
      content.push(l.slice(ci));
    }
    // trailing empty lines
    let last = content.length;
    while (last > 0 && content[last - 1] === '') last--;
    const body = content.slice(0, last).join('\n');
    const trailing = content.length - last;
    if (last === 0) {
      if (chomp === '+') return '\n'.repeat(trailing);
      return '';
    }
    if (chomp === '-') return body;
    if (chomp === '+') return body + '\n' + '\n'.repeat(trailing);
    return body + '\n';
  };

  const valueAfter = (rest: string, parentIndent: number): unknown => {
    if (rest === '') {
      skipBlank();
      if (i >= lines.length) return null;
      const n = indentOf(lines[i]!);
      if (n <= parentIndent) return null;
      return node(n);
    }
    if (rest[0] === '|') return blockScalar(rest, parentIndent);
    if (rest.startsWith('# ') || rest === '#') bail();
    return inlineScalar(rest);
  };

  const map = (n: number): Record<string, unknown> => {
    const o: Record<string, unknown> = {};
    const seen = new Set<string>();
    for (;;) {
      skipBlank();
      if (i >= lines.length) break;
      const l = lines[i]!;
      const ind = indentOf(l);
      if (ind < n) break;
      if (ind > n) bail();
      const s = l.slice(n);
      if (s[0] === '#' || s.startsWith('- ') || s === '-') bail();
      const kt = keyToken(s);
      if (!kt) bail();
      const [k, rest] = kt!;
      if (seen.has(k) || k === '__proto__') bail();
      seen.add(k);
      const line = i;
      i++;
      const v = valueAfter(rest, n);
      o[k] = v;
      setPos(o, k, line);
    }
    return o;
  };

  const seq = (n: number): unknown[] => {
    const a: unknown[] = [];
    for (;;) {
      skipBlank();
      if (i >= lines.length) break;
      const l = lines[i]!;
      const ind = indentOf(l);
      if (ind < n) break;
      if (ind > n) bail();
      const s = l.slice(n);
      if (!(s.startsWith('- ') || s === '-')) break;
      const line = i;
      const rest = s === '-' ? '' : s.slice(2);
      let v: unknown;
      if (rest === '') { i++; v = valueAfter('', n); }
      else if (rest.startsWith('- ') || rest === '-' || (rest[0] !== '"' && rest[0] !== "'" && rest[0] !== '|' && keyTokenSafe(rest))) {
        // nested collection starting on the dash line: re-indent the line and parse at n + 2
        lines[i] = ' '.repeat(n + 2) + rest;
        v = node(n + 2);
      } else if ((rest[0] === '"' || rest[0] === "'") && isQuotedKey(rest)) {
        lines[i] = ' '.repeat(n + 2) + rest;
        v = node(n + 2);
      } else { i++; v = valueAfter(rest, n); }
      setPos(a, a.length, line);
      a.push(v);
    }
    return a;
  };

  const keyTokenSafe = (s: string): boolean => {
    try { return keyToken(s) !== undefined; } catch { return false; }
  };
  const isQuotedKey = (s: string): boolean => {
    try { const [, rest] = s[0] === '"' ? dq(s) : sq(s); return rest === ':' || rest.startsWith(': '); } catch { return false; }
  };

  const node = (n: number): unknown => {
    skipBlank();
    const l = lines[i]!;
    const s = l.slice(n);
    if (s[0] === '#' || s.startsWith('---') || s.startsWith('...') || s[0] === '%') bail();
    if (s.startsWith('- ') || s === '-') return seq(n);
    if ((s[0] === '"' || s[0] === "'") ? isQuotedKey(s) : keyTokenSafe(s)) return map(n);
    // a scalar node on its own line (document root, or a value on the line after "key:")
    i++;
    if (s[0] === '|') return blockScalar(s, n - 1);
    return inlineScalar(s);
  };

  try {
    skipBlank();
    if (i >= lines.length) return { value: undefined, pos };
    const n = indentOf(lines[i]!);
    if (n !== 0) return undefined;
    const value = node(0);
    skipBlank();
    if (i < lines.length) return undefined;
    return { value, pos };
  } catch (e) {
    if (e instanceof Bail) return undefined;
    throw e;
  }
}
