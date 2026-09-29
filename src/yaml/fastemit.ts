/**
 * Fast emitter for comment-free values in the canonical form of `serializeDoc` (E-20 merge latency, E-27 bundle output).
 *
 * Mirrors the pinned yaml library's block-style output under SERIALIZER_OPTIONS plus the serializer's forced
 * quoting (src/yaml/serialize.ts `forcedQuote`). Anything it is not certain about — control or unsafe characters,
 * multi-line strings that would be double-quoted, document markers, strings that look like YAML 1.1 values it does not
 * classify exactly — makes it return `undefined`, and the caller uses the library serializer. Byte equality with
 * `serializeValue` is checked by a property test (poc/E-20, TC-E20-17b).
 */
import { orderValue } from '../normalize/order.ts';
import { childContext, compareKeys, elementContext } from '../oas/context.ts';
import { renderHeader, type LinkKind } from './header.ts';
import { forcedQuote } from './serialize.ts';

class Bail extends Error {}
const bail = (): never => { throw new Bail(); };

// yaml library: plainString "not allowed" test (stringifyString.js)
const NOT_PLAIN = /^[\n\t ,[\]{}#&*!|>'"%@`]|^[?-]$|^[?-][ \t]|[\n:][ \t]|[ \t]\n|[\n\t ]#|[\n\t :]$/;
// YAML 1.2 core tags (tests used by the library's actualString check)
const CORE = [/^(?:~|[Nn]ull|NULL)?$/, /^(?:[Tt]rue|TRUE|[Ff]alse|FALSE)$/, /^0o[0-7]+$/, /^[-+]?[0-9]+$/, /^0x[0-9a-fA-F]+$/, /^(?:[-+]?\.(?:inf|Inf|INF)|\.nan|\.NaN|\.NAN)$/, /^[-+]?(?:\.[0-9]+|[0-9]+(?:\.[0-9]*)?)[eE][-+]?[0-9]+$/, /^[-+]?(?:\.[0-9]+|[0-9]+\.[0-9]*)$/];
const UNSAFE = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u00a0\u2028\u2029\ufeff\r\ud800-\udfff]/;

function dq(s: string): string {
  return JSON.stringify(s);
}

/** Single-line string as plain or double-quoted (key or value), exactly as serializeDoc + the library decide. */
function inlineString(s: string, isKey: boolean): string {
  if (isKey && (s === '' || s.length > 1000)) bail();
  if (UNSAFE.test(s) || s.includes('\n')) bail();
  if (/^(?:%|---|\.\.\.)/.test(s)) bail();
  if (forcedQuote(s)) return dq(s);
  if (NOT_PLAIN.test(s)) return dq(s);
  for (const re of CORE) if (re.test(s)) return dq(s);
  return s;
}

/** Literal block scalar (blockString, literal branch) for a multi-line value; `indent` is the content indentation. */
function blockString(value: string, indent: string): string {
  if (UNSAFE.test(value)) bail();
  if (value.split('\n').some((l) => /[ \t]$/.test(l))) bail(); // forcedQuote → double-quoted multi-line
  if (/\n[\t ]+$/.test(value)) bail();
  if (/^(?:%|---|\.\.\.)/m.test(value)) bail();
  let endStart = value.length;
  for (; endStart > 0; --endStart) {
    const ch = value[endStart - 1];
    if (ch !== '\n' && ch !== '\t' && ch !== ' ') break;
  }
  let end = value.substring(endStart);
  const endNlPos = end.indexOf('\n');
  let chomp: string;
  if (endNlPos === -1) chomp = '-';
  else if (value === end || endNlPos !== end.length - 1) chomp = '+';
  else chomp = '';
  let v = value;
  if (end) {
    v = v.slice(0, -end.length);
    if (end[end.length - 1] === '\n') end = end.slice(0, -1);
    end = end.replace(/(^|(?<!\n))\n+(?!\n|$)/g, `$&${indent}`);
  }
  let startWithSpace = false;
  let startEnd = 0;
  let startNlPos = -1;
  for (; startEnd < v.length; ++startEnd) {
    const ch = v[startEnd];
    if (ch === ' ') startWithSpace = true;
    else if (ch === '\n') startNlPos = startEnd;
    else break;
  }
  let start = v.substring(0, startNlPos < startEnd ? startNlPos + 1 : startEnd);
  if (start) {
    v = v.substring(start.length);
    start = start.replace(/\n+/g, `$&${indent}`);
  }
  const header = (startWithSpace ? (indent ? '2' : '1') : '') + chomp;
  v = v.replace(/\n+/g, `$&${indent}`);
  return `|${header}\n${indent}${start}${v}${end}`;
}

function scalar(v: unknown, contentIndent: string): string {
  if (v === null) return 'null';
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) bail();
    return Object.is(v, -0) ? '-0' : JSON.stringify(v);
  }
  if (typeof v === 'string') {
    if (v.includes('\n')) return blockString(v, contentIndent);
    return inlineString(v, false);
  }
  return bail();
}

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

const INTEGER_LIKE = /^(?:0|[1-9][0-9]*)$/;

/**
 * Map keys in canonical order. JS objects enumerate integer-like keys first, so the order is recomputed here from the
 * context tables (as orderAst does on the AST); an authored-order map (`properties`) with integer-like keys cannot be
 * recovered from a JS object, so the emitter bails out.
 */
function mapKeys(o: Record<string, unknown>, ctx: string, parentCtx: string, key: string | number): string[] {
  const keys = Object.keys(o);
  if (ctx === 'Opaque') { if (keys.length > 1 && keys.some((k) => INTEGER_LIKE.test(k))) bail(); return keys; }
  if (parentCtx === 'Schema' && key === 'properties') { if (keys.length > 1 && keys.some((k) => INTEGER_LIKE.test(k))) bail(); return keys; }
  if (ctx === 'Scalar' || ctx === 'Text') return keys;
  const orderCtx = ctx.startsWith('map<') || ctx === 'Paths' || ctx === 'Callback' ? 'named' : ctx;
  return [...keys].sort((a, b) => compareKeys(orderCtx, a, b));
}

function emitMap(o: Record<string, unknown>, indent: string, out: string[], ctx: string, parentCtx: string, pkey: string | number): void {
  for (const k of mapKeys(o, ctx, parentCtx, pkey)) {
    const v = o[k];
    const key = inlineString(k, true);
    const child = indent + '  ';
    const cctx = childContext(ctx, k, v);
    if (Array.isArray(v)) {
      if (!v.length) { out.push(`${indent}${key}:`, `${child}[]`); continue; } // resetStyles sets flow = false
      out.push(`${indent}${key}:`);
      emitSeq(v, child, out, cctx);
    } else if (isObj(v)) {
      if (!Object.keys(v).length) { out.push(`${indent}${key}:`, `${child}{}`); continue; }
      out.push(`${indent}${key}:`);
      emitMap(v, child, out, cctx, ctx, k);
    } else out.push(`${indent}${key}: ${scalar(v, child)}`);
  }
}

function emitSeq(a: unknown[], indent: string, out: string[], ctx: string): void {
  a.forEach((v, i) => {
    const child = indent + '  ';
    const ectx = elementContext(ctx, i, v);
    if (Array.isArray(v)) {
      if (!v.length) { out.push(`${indent}- []`); return; }
      const sub: string[] = [];
      emitSeq(v, child, sub, ectx);
      sub[0] = `${indent}- ${sub[0]!.slice(child.length)}`;
      out.push(...sub);
    } else if (isObj(v)) {
      if (!Object.keys(v).length) { out.push(`${indent}- {}`); return; }
      const sub: string[] = [];
      emitMap(v, child, sub, ectx, ctx, i);
      sub[0] = `${indent}- ${sub[0]!.slice(child.length)}`;
      out.push(...sub);
    } else out.push(`${indent}- ${scalar(v, child)}`);
  });
}

export interface EmitHeader { comments?: string[]; links?: { kind: LinkKind; target: string }[]; malformed?: { raw: string }[] }

/** Canonical text of a comment-free value, or undefined when the fast emitter is not certain. */
export function fastEmit(value: unknown, rootCtx: string, header: EmitHeader = {}, opts: { ordered?: boolean } = {}): string | undefined {
  try {
    const head = renderHeader({ comments: header.comments ?? [], links: header.links ?? [], malformed: header.malformed ?? [] });
    if (value === undefined) return head;
    const v = opts.ordered ? value : orderValue(value, rootCtx);
    const out: string[] = [];
    if (Array.isArray(v)) { if (!v.length) out.push('[]'); else emitSeq(v, '', out, rootCtx); }
    else if (isObj(v)) { if (!Object.keys(v).length) out.push('{}'); else emitMap(v, '', out, rootCtx, '', ''); }
    else {
      if (typeof v === 'string' && v.includes('\n')) bail();
      out.push(scalar(v, ''));
    }
    // the library writes contents + '\n' (a keep-chomped block scalar at the end keeps its extra newlines)
    return head + out.join('\n') + '\n';
  } catch (e) {
    if (e instanceof Bail) return undefined;
    throw e;
  }
}
