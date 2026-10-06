/**
 * Validator runtime copied verbatim into every generated TypeScript package (POC E-47): a small Zod-like API
 * (`object().pick().omit().extend().required()`), no dependencies. Types are generated separately (TS design §6.2),
 * so the runtime checks values and does not infer types.
 */
export interface Issue { path: string; message: string }
export type Result = { success: true; data: unknown } | { success: false; issues: Issue[] };

export abstract class Schema {
  abstract check(v: unknown, path: string, issues: Issue[]): void;
  safeParse(v: unknown): Result {
    const issues: Issue[] = [];
    this.check(v, '', issues);
    return issues.length ? { success: false, issues } : { success: true, data: v };
  }
  parse(v: unknown): unknown {
    const r = this.safeParse(v);
    if (!r.success) throw new Error(`invalid value: ${r.issues.map((i) => `${i.path || '/'} ${i.message}`).join('; ')}`);
    return v;
  }
  nullable(): Schema { return new Nullable(this); }
}

class Nullable extends Schema {
  constructor(readonly inner: Schema) { super(); }
  check(v: unknown, p: string, out: Issue[]): void { if (v !== null) this.inner.check(v, p, out); }
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const sameJson = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
const len = (s: string) => [...s].length;

export class StringSchema extends Schema {
  private lo?: number; private hi?: number; private re?: RegExp; private values?: string[];
  min(n: number): this { this.lo = n; return this; }
  max(n: number): this { this.hi = n; return this; }
  pattern(re: string): this { this.re = new RegExp(re, 'u'); return this; }
  format(_f: string): this { return this; }
  check(v: unknown, p: string, out: Issue[]): void {
    if (typeof v !== 'string') { out.push({ path: p, message: 'expected string' }); return; }
    if (this.lo !== undefined && len(v) < this.lo) out.push({ path: p, message: `shorter than ${this.lo}` });
    if (this.hi !== undefined && len(v) > this.hi) out.push({ path: p, message: `longer than ${this.hi}` });
    if (this.re && !this.re.test(v)) out.push({ path: p, message: 'does not match the pattern' });
    if (this.values && !this.values.includes(v)) out.push({ path: p, message: 'not an allowed value' });
  }
}

export class NumberSchema extends Schema {
  private integer = false; private lo?: number; private hi?: number; private xlo?: number; private xhi?: number; private mult?: number;
  int(): this { this.integer = true; return this; }
  min(n: number): this { this.lo = n; return this; }
  max(n: number): this { this.hi = n; return this; }
  gt(n: number): this { this.xlo = n; return this; }
  lt(n: number): this { this.xhi = n; return this; }
  multipleOf(n: number): this { this.mult = n; return this; }
  check(v: unknown, p: string, out: Issue[]): void {
    if (typeof v !== 'number' || !Number.isFinite(v)) { out.push({ path: p, message: 'expected number' }); return; }
    if (this.integer && !Number.isInteger(v)) out.push({ path: p, message: 'expected integer' });
    if (this.lo !== undefined && v < this.lo) out.push({ path: p, message: `below ${this.lo}` });
    if (this.hi !== undefined && v > this.hi) out.push({ path: p, message: `above ${this.hi}` });
    if (this.xlo !== undefined && v <= this.xlo) out.push({ path: p, message: `not above ${this.xlo}` });
    if (this.xhi !== undefined && v >= this.xhi) out.push({ path: p, message: `not below ${this.xhi}` });
    if (this.mult !== undefined && Math.abs(v / this.mult - Math.round(v / this.mult)) > 1e-9) out.push({ path: p, message: `not a multiple of ${this.mult}` });
  }
}

class Primitive extends Schema {
  constructor(readonly kind: 'boolean' | 'null' | 'unknown' | 'never') { super(); }
  check(v: unknown, p: string, out: Issue[]): void {
    if (this.kind === 'boolean' && typeof v !== 'boolean') out.push({ path: p, message: 'expected boolean' });
    if (this.kind === 'null' && v !== null) out.push({ path: p, message: 'expected null' });
    if (this.kind === 'never') out.push({ path: p, message: 'not allowed' });
  }
}

class Enum extends Schema {
  constructor(readonly values: unknown[]) { super(); }
  check(v: unknown, p: string, out: Issue[]): void { if (!this.values.some((x) => sameJson(x, v))) out.push({ path: p, message: 'not an allowed value' }); }
}

export class ArraySchema extends Schema {
  private lo?: number; private hi?: number; private uniq = false;
  constructor(readonly item: Schema) { super(); }
  min(n: number): this { this.lo = n; return this; }
  max(n: number): this { this.hi = n; return this; }
  unique(): this { this.uniq = true; return this; }
  check(v: unknown, p: string, out: Issue[]): void {
    if (!Array.isArray(v)) { out.push({ path: p, message: 'expected array' }); return; }
    if (this.lo !== undefined && v.length < this.lo) out.push({ path: p, message: `fewer than ${this.lo} items` });
    if (this.hi !== undefined && v.length > this.hi) out.push({ path: p, message: `more than ${this.hi} items` });
    if (this.uniq && new Set(v.map((x) => JSON.stringify(x))).size !== v.length) out.push({ path: p, message: 'items are not unique' });
    v.forEach((x, i) => this.item.check(x, `${p}/${i}`, out));
  }
}

export class ObjectSchema extends Schema {
  constructor(readonly shape: Record<string, Schema>, readonly req: string[] = [], readonly rest?: Schema, readonly lo?: number, readonly hi?: number) { super(); }
  private with(shape: Record<string, Schema>, req: string[], rest = this.rest): ObjectSchema { return new ObjectSchema(shape, [...new Set(req)], rest, this.lo, this.hi); }
  pick(keys: string[]): ObjectSchema { return this.with(Object.fromEntries(Object.entries(this.shape).filter(([k]) => keys.includes(k))), this.req.filter((k) => keys.includes(k))); }
  omit(keys: string[]): ObjectSchema { return this.with(Object.fromEntries(Object.entries(this.shape).filter(([k]) => !keys.includes(k))), this.req.filter((k) => !keys.includes(k))); }
  extend(shape: Record<string, Schema>): ObjectSchema { return this.with({ ...this.shape, ...shape }, this.req); }
  required(keys: string[]): ObjectSchema { return this.with(this.shape, [...this.req, ...keys]); }
  partial(): ObjectSchema { return this.with(this.shape, []); }
  strict(): ObjectSchema { return this.with(this.shape, this.req, new Primitive('never')); }
  catchall(s: Schema): ObjectSchema { return this.with(this.shape, this.req, s); }
  bounds(lo?: number, hi?: number): ObjectSchema { return new ObjectSchema(this.shape, this.req, this.rest, lo, hi); }
  check(v: unknown, p: string, out: Issue[]): void {
    if (!isObj(v)) { out.push({ path: p, message: 'expected object' }); return; }
    for (const k of this.req) if (!(k in v)) out.push({ path: `${p}/${k}`, message: 'required' });
    const n = Object.keys(v).length;
    if (this.lo !== undefined && n < this.lo) out.push({ path: p, message: `fewer than ${this.lo} properties` });
    if (this.hi !== undefined && n > this.hi) out.push({ path: p, message: `more than ${this.hi} properties` });
    for (const [k, x] of Object.entries(v)) {
      const s = Object.prototype.hasOwnProperty.call(this.shape, k) ? this.shape[k] : this.rest;
      s?.check(x, `${p}/${k}`, out);
    }
  }
}

class Union extends Schema {
  constructor(readonly options: Schema[], readonly mode: 'one' | 'any') { super(); }
  check(v: unknown, p: string, out: Issue[]): void {
    const ok = this.options.filter((o) => o.safeParse(v).success).length;
    if (this.mode === 'one' ? ok !== 1 : ok === 0) out.push({ path: p, message: this.mode === 'one' ? `matches ${ok} options, expected exactly one` : 'matches no option' });
  }
}

class AllOf extends Schema {
  constructor(readonly parts: Schema[]) { super(); }
  check(v: unknown, p: string, out: Issue[]): void { for (const s of this.parts) s.check(v, p, out); }
}

class Not extends Schema {
  constructor(readonly inner: Schema) { super(); }
  check(v: unknown, p: string, out: Issue[]): void { if (this.inner.safeParse(v).success) out.push({ path: p, message: 'matches a forbidden schema' }); }
}

class Lazy extends Schema {
  constructor(readonly get: () => Schema) { super(); }
  check(v: unknown, p: string, out: Issue[]): void { this.get().check(v, p, out); }
}

export const v = {
  string: () => new StringSchema(),
  number: () => new NumberSchema(),
  boolean: () => new Primitive('boolean'),
  null: () => new Primitive('null'),
  unknown: () => new Primitive('unknown'),
  never: () => new Primitive('never'),
  enumOf: (values: unknown[]) => new Enum(values),
  array: (item: Schema) => new ArraySchema(item),
  object: (shape: Record<string, Schema>, required: string[] = []) => new ObjectSchema(shape, required),
  union: (options: Schema[], mode: 'one' | 'any' = 'any') => new Union(options, mode),
  allOf: (parts: Schema[]) => new AllOf(parts),
  not: (inner: Schema) => new Not(inner),
  lazy: (get: () => Schema) => new Lazy(get),
  types: (...types: Schema[]) => new Union(types, 'any'),
};
