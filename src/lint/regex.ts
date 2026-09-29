/**
 * Linear-time evaluation of untrusted JSON Schema `pattern` values (proposal P-14, SC-013).
 *
 * No regex dependency is allowed in the POC, so this is a small Thompson-NFA / Pike-VM engine for the ECMA-262
 * subset used by API contracts: literals, `.`, classes with ranges and negation, `\d \w \s \D \W \S \b \B`,
 * `\xHH \uHHHH \u{…}`, anchors, groups (capturing, non-capturing, named — captures are not needed), alternation and
 * the quantifiers `* + ? {n} {n,} {n,m}` (greedy or lazy). Matching is O(pattern × input), so catastrophic patterns
 * such as `^(a+)+$` complete in linear time. Backreferences, lookaround, Unicode property escapes and patterns whose
 * expanded program exceeds MAX_PROGRAM are refused with a reason: the caller reports coverage `unsupported`, never a
 * guess. A step budget bounds the work as a second safety net.
 */

export const MAX_PROGRAM = 20000;
export const DEFAULT_STEP_BUDGET = 2_000_000;

type Pred = (cp: number) => boolean;
type Node =
  | { t: 'char'; p: Pred }
  | { t: 'seq'; items: Node[] }
  | { t: 'alt'; alts: Node[] }
  | { t: 'rep'; node: Node; min: number; max: number }
  | { t: 'bol' } | { t: 'eol' } | { t: 'wb'; neg: boolean };

export class RegexUnsupported extends Error {}

const isLineTerm = (c: number) => c === 10 || c === 13 || c === 0x2028 || c === 0x2029;
const isDigit = (c: number) => c >= 48 && c <= 57;
const isWord = (c: number) => isDigit(c) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95;
const WS = new Set([9, 10, 11, 12, 13, 32, 0xa0, 0x1680, 0x2028, 0x2029, 0x202f, 0x205f, 0x3000, 0xfeff]);
const isSpace = (c: number) => WS.has(c) || (c >= 0x2000 && c <= 0x200a);

class Parser {
  i = 0;
  readonly cps: number[];
  constructor(src: string) { this.cps = [...src].map((c) => c.codePointAt(0)!); }
  peek(): number | undefined { return this.cps[this.i]; }
  eat(c: string): boolean { if (this.cps[this.i] === c.codePointAt(0)) { this.i++; return true; } return false; }
  parse(): Node {
    const n = this.alt();
    if (this.i < this.cps.length) throw new RegexUnsupported(`unexpected character at ${this.i}`);
    return n;
  }
  alt(): Node {
    const alts = [this.seq()];
    while (this.eat('|')) alts.push(this.seq());
    return alts.length === 1 ? alts[0]! : { t: 'alt', alts };
  }
  seq(): Node {
    const items: Node[] = [];
    for (;;) {
      const c = this.peek();
      if (c === undefined || c === 0x7c /* | */ || c === 0x29 /* ) */) break;
      let atom = this.atom();
      atom = this.quant(atom);
      items.push(atom);
    }
    return { t: 'seq', items };
  }
  quant(atom: Node): Node {
    for (;;) {
      let min: number; let max: number;
      if (this.eat('*')) { min = 0; max = Infinity; }
      else if (this.eat('+')) { min = 1; max = Infinity; }
      else if (this.eat('?')) { min = 0; max = 1; }
      else if (this.peek() === 0x7b /* { */ && this.braceAhead()) {
        this.i++;
        min = this.int();
        max = min;
        if (this.eat(',')) max = this.peek() === 0x7d ? Infinity : this.int();
        if (!this.eat('}')) throw new RegexUnsupported('bad quantifier');
        if (max < min) throw new RegexUnsupported('quantifier out of order');
      } else return atom;
      this.eat('?'); // lazy: irrelevant for a yes/no match
      if (atom.t === 'bol' || atom.t === 'eol' || atom.t === 'wb') throw new RegexUnsupported('quantified assertion');
      atom = { t: 'rep', node: atom, min, max };
    }
  }
  braceAhead(): boolean {
    let j = this.i + 1;
    let digits = 0;
    while (this.cps[j] !== undefined && isDigit(this.cps[j]!)) { j++; digits++; }
    if (!digits) return false;
    if (this.cps[j] === 0x2c) { j++; while (this.cps[j] !== undefined && isDigit(this.cps[j]!)) j++; }
    return this.cps[j] === 0x7d;
  }
  int(): number {
    let n = 0; let d = 0;
    while (this.peek() !== undefined && isDigit(this.peek()!)) { n = n * 10 + (this.peek()! - 48); this.i++; d++; if (n > 100000) throw new RegexUnsupported('quantifier too large'); }
    if (!d) throw new RegexUnsupported('bad quantifier');
    return n;
  }
  atom(): Node {
    const c = this.cps[this.i++]!;
    switch (c) {
      case 0x5e: return { t: 'bol' };
      case 0x24: return { t: 'eol' };
      case 0x2e: return { t: 'char', p: (x) => !isLineTerm(x) };
      case 0x28: { // (
        if (this.eat('?')) {
          if (this.eat(':')) { /* non-capturing */ }
          else if (this.peek() === 0x3c /* < */ && this.cps[this.i + 1] !== 0x3d && this.cps[this.i + 1] !== 0x21) {
            this.i++;
            while (this.peek() !== undefined && this.peek() !== 0x3e) this.i++;
            if (!this.eat('>')) throw new RegexUnsupported('bad group name');
          } else throw new RegexUnsupported('lookaround is not supported');
        }
        const n = this.alt();
        if (!this.eat(')')) throw new RegexUnsupported('unbalanced parenthesis');
        return n;
      }
      case 0x5b: return { t: 'char', p: this.cls() };
      case 0x5c: return this.escape(false) as Node;
      case 0x29: case 0x2a: case 0x2b: case 0x3f: throw new RegexUnsupported('nothing to repeat');
      default: return { t: 'char', p: (x) => x === c };
    }
  }
  escape(inClass: boolean): Node | Pred {
    const c = this.cps[this.i++];
    if (c === undefined) throw new RegexUnsupported('trailing backslash');
    const ch = String.fromCodePoint(c);
    const pred = (p: Pred) => (inClass ? p : ({ t: 'char', p } as Node));
    switch (ch) {
      case 'd': return pred(isDigit);
      case 'D': return pred((x) => !isDigit(x));
      case 'w': return pred(isWord);
      case 'W': return pred((x) => !isWord(x));
      case 's': return pred(isSpace);
      case 'S': return pred((x) => !isSpace(x));
      case 'b': return inClass ? (x: number) => x === 8 : { t: 'wb', neg: false };
      case 'B': if (inClass) throw new RegexUnsupported('\\B in class'); return { t: 'wb', neg: true };
      case 'n': return pred((x) => x === 10);
      case 'r': return pred((x) => x === 13);
      case 't': return pred((x) => x === 9);
      case 'f': return pred((x) => x === 12);
      case 'v': return pred((x) => x === 11);
      case '0': if (this.peek() !== undefined && isDigit(this.peek()!)) throw new RegexUnsupported('octal escape'); return pred((x) => x === 0);
      case 'x': { const v = this.hex(2); return pred((x) => x === v); }
      case 'u': {
        if (this.eat('{')) { let v = 0; let d = 0; while (this.peek() !== undefined && this.peek() !== 0x7d) { v = v * 16 + this.hexDigit(); d++; } if (!this.eat('}') || !d) throw new RegexUnsupported('bad \\u{}'); return pred((x) => x === v); }
        const v = this.hex(4); return pred((x) => x === v);
      }
      case 'c': { const l = this.cps[this.i++]; if (l === undefined) throw new RegexUnsupported('bad \\c'); const v = l % 32; return pred((x) => x === v); }
      case 'p': case 'P': throw new RegexUnsupported('Unicode property escapes are not supported');
      case 'k': throw new RegexUnsupported('named backreferences are not supported');
      default:
        if (/[1-9]/.test(ch)) throw new RegexUnsupported('backreferences are not supported');
        if (/[A-Za-z]/.test(ch)) throw new RegexUnsupported(`unknown escape \\${ch}`);
        return pred((x) => x === c);
    }
  }
  hexDigit(): number {
    const c = this.cps[this.i++];
    if (c === undefined) throw new RegexUnsupported('bad hex escape');
    const v = parseInt(String.fromCodePoint(c), 16);
    if (Number.isNaN(v)) throw new RegexUnsupported('bad hex escape');
    return v;
  }
  hex(n: number): number { let v = 0; for (let k = 0; k < n; k++) v = v * 16 + this.hexDigit(); return v; }
  cls(): Pred {
    const neg = this.eat('^');
    const parts: Pred[] = [];
    let first = true;
    for (;;) {
      const c = this.peek();
      if (c === undefined) throw new RegexUnsupported('unterminated class');
      if (c === 0x5d && !first) { this.i++; break; }
      if (c === 0x5d && first) { this.i++; break; } // `[]` matches nothing, `[^]` anything
      first = false;
      const lo = this.classAtom();
      if (this.peek() === 0x2d && this.cps[this.i + 1] !== 0x5d && this.cps[this.i + 1] !== undefined && typeof lo === 'number') {
        this.i++;
        const hi = this.classAtom();
        if (typeof hi !== 'number') throw new RegexUnsupported('class range with a class escape');
        if (hi < lo) throw new RegexUnsupported('class range out of order');
        parts.push((x) => x >= lo && x <= hi);
      } else parts.push(typeof lo === 'number' ? (x) => x === lo : lo);
    }
    return neg ? (x) => !parts.some((p) => p(x)) : (x) => parts.some((p) => p(x));
  }
  classAtom(): number | Pred {
    const c = this.cps[this.i++]!;
    if (c !== 0x5c) return c;
    const save = this.i;
    const e = this.escape(true) as Pred;
    // a single-character escape yields a number for ranges
    const single = [...Array(0x80).keys()].filter((x) => e(x));
    const esc = String.fromCodePoint(this.cps[save]!);
    if ('dDwWsS'.includes(esc)) return e;
    if (single.length === 1) return single[0]!;
    // non-ASCII single character (\u, \x, \u{})
    for (let x = 0x80; x < 0x110000; x += 1) if (e(x)) return x;
    return e;
  }
}

// ---- compile to a Pike VM program ----
type Inst =
  | { op: 'char'; p: Pred }
  | { op: 'split'; x: number; y: number }
  | { op: 'jmp'; x: number }
  | { op: 'bol' } | { op: 'eol' } | { op: 'wb'; neg: boolean }
  | { op: 'match' };

function compile(node: Node): Inst[] {
  const prog: Inst[] = [];
  const emit = (i: Inst) => { if (prog.length >= MAX_PROGRAM) throw new RegexUnsupported('pattern too large for the linear-time engine'); prog.push(i); return prog.length - 1; };
  const gen = (n: Node): void => {
    switch (n.t) {
      case 'char': emit({ op: 'char', p: n.p }); return;
      case 'bol': emit({ op: 'bol' }); return;
      case 'eol': emit({ op: 'eol' }); return;
      case 'wb': emit({ op: 'wb', neg: n.neg }); return;
      case 'seq': for (const x of n.items) gen(x); return;
      case 'alt': {
        const jumps: number[] = [];
        for (let k = 0; k < n.alts.length - 1; k++) {
          const s = emit({ op: 'split', x: 0, y: 0 });
          (prog[s] as { x: number }).x = prog.length;
          gen(n.alts[k]!);
          jumps.push(emit({ op: 'jmp', x: 0 }));
          (prog[s] as { y: number }).y = prog.length;
        }
        gen(n.alts[n.alts.length - 1]!);
        for (const j of jumps) (prog[j] as { x: number }).x = prog.length;
        return;
      }
      case 'rep': {
        for (let k = 0; k < n.min; k++) gen(n.node);
        if (n.max === Infinity) {
          const s = emit({ op: 'split', x: 0, y: 0 });
          (prog[s] as { x: number }).x = prog.length;
          gen(n.node);
          emit({ op: 'jmp', x: s });
          (prog[s] as { y: number }).y = prog.length;
        } else {
          const splits: number[] = [];
          for (let k = n.min; k < n.max; k++) {
            const s = emit({ op: 'split', x: 0, y: 0 });
            (prog[s] as { x: number }).x = prog.length;
            splits.push(s);
            gen(n.node);
          }
          for (const s of splits) (prog[s] as { y: number }).y = prog.length;
        }
        return;
      }
    }
  };
  gen(node);
  emit({ op: 'match' });
  return prog;
}

export type SafeRegex =
  | { ok: true; test(input: string, budget?: number): boolean | 'budget'; size: number }
  | { ok: false; reason: string };

/** Compile an untrusted ECMA-262 pattern into a linear-time matcher, or refuse it with a reason. */
export function compileSafeRegex(pattern: string): SafeRegex {
  let prog: Inst[];
  try {
    prog = compile(new Parser(pattern).parse());
  } catch (e) {
    if (e instanceof RegexUnsupported) return { ok: false, reason: e.message };
    throw e;
  }
  const test = (input: string, budget = DEFAULT_STEP_BUDGET): boolean | 'budget' => {
    const cps = [...input].map((c) => c.codePointAt(0)!);
    let steps = 0;
    let clist: number[] = [];
    let mark = new Int32Array(prog.length).fill(-1);
    const add = (list: number[], pc: number, pos: number, gen: number): boolean => {
      // iterative epsilon closure; returns true if Match reached
      const stack = [pc];
      while (stack.length) {
        const p = stack.pop()!;
        if (mark[p] === gen) continue;
        mark[p] = gen;
        if (++steps > budget) throw new RangeError('budget');
        const ins = prog[p]!;
        switch (ins.op) {
          case 'jmp': stack.push(ins.x); break;
          case 'split': stack.push(ins.y, ins.x); break;
          case 'bol': if (pos === 0) stack.push(p + 1); break;
          case 'eol': if (pos === cps.length) stack.push(p + 1); break;
          case 'wb': {
            const a = pos > 0 && isWord(cps[pos - 1]!);
            const b = pos < cps.length && isWord(cps[pos]!);
            if ((a !== b) !== ins.neg) stack.push(p + 1);
            break;
          }
          case 'match': return true;
          case 'char': list.push(p); break;
        }
      }
      return false;
    };
    try {
      let gen = 0;
      for (let pos = 0; pos <= cps.length; pos++) {
        // unanchored search: a new thread starts at every position
        if (add(clist, 0, pos, gen)) return true;
        if (pos === cps.length) break;
        const nlist: number[] = [];
        const ngen = gen + 1;
        const c = cps[pos]!;
        for (const p of clist) {
          const ins = prog[p] as { op: 'char'; p: Pred };
          if (++steps > budget) throw new RangeError('budget');
          if (ins.p(c) && add(nlist, p + 1, pos + 1, ngen)) return true;
        }
        clist = nlist;
        gen = ngen;
        if (gen > 1e9) { mark = new Int32Array(prog.length).fill(-1); gen = 0; }
      }
      return false;
    } catch (e) {
      if (e instanceof RangeError && e.message === 'budget') return 'budget';
      throw e;
    }
  };
  return { ok: true, test, size: prog.length };
}
