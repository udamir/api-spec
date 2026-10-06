/**
 * Operation catalogue framework (Migrations design §4.1): every operation has argument rules, preconditions (thrown as
 * `OpError`), an effect on a working state, an inverse and the arguments rebase retargets (§7.2 R2).
 */
import { posix } from 'node:path';
import { clone, isPlainObject } from '../../util/canon.ts';
import { kindOfPath, type TreeState } from '../../change/state.ts';
import type { Change, Intent } from '../types.ts';
import { entitiesOf, entityDirFor, relRef, schemaFileFor, viewFileFor, type EntityRef } from '../model.ts';

export type OpErrorCode = 'missing' | 'exists' | 'invalid' | 'unsafe' | 'unsupported' | 'precondition';

export class OpError extends Error {
  constructor(readonly code: OpErrorCode, message: string, readonly element?: { file: string; path: string }, readonly detail?: { current?: unknown; expected?: unknown }) { super(message); }
}

export type Area = 'entity' | 'field' | 'relation' | 'view' | 'endpoint' | 'schema' | 'shared' | 'examples' | 'root' | 'low-level';

/** Authored change without its ID (inverses, fixes and writers produce these). */
export type ChangeSpec = Omit<Change, 'id'>;

export interface OpCtx {
  readonly s: TreeState;
  readonly intents: Intent[];
  /** files written or removed by the operation */
  readonly touched: Set<string>;
  get(file: string): unknown;
  has(file: string): boolean;
  put(file: string, value: unknown): void;
  del(file: string): void;
}

export function makeCtx(s: TreeState): OpCtx {
  const touched = new Set<string>();
  const intents: Intent[] = [];
  return {
    s, intents, touched,
    get: (file) => clone(s.files.get(file)?.value),
    has: (file) => s.files.has(file),
    put: (file, value) => { touched.add(file); s.files.set(file, { kind: s.files.get(file)?.kind ?? kindOfPath(s, file), value }); },
    del: (file) => { touched.add(file); s.files.delete(file); },
  };
}

export interface RefArgs {
  entity?: string[];
  view?: string[];
  endpoint?: string[];
  /** [entity arg, field arg] pairs */
  field?: [string, string][];
}

export interface OpDef {
  name: string;
  area: Area;
  required: string[];
  optional?: string[];
  refs?: RefArgs;
  /** JSON Patch, Merge Patch, Overlay */
  lowLevel?: boolean;
  apply(ctx: OpCtx, args: Record<string, unknown>): void | Promise<void>;
  /** semantic inverse computed on the state before the change (§9.2); undefined = use the primitive inverse */
  inverse?(args: Record<string, unknown>, before: TreeState): ChangeSpec[] | undefined;
  /** where the operation's main value lives and which argument holds it (rebase R4 rewrites, `resolve --value-file`) */
  valueArg?(args: Record<string, unknown>, s: TreeState): { file: string; path: string; arg: string } | undefined;
  /** element key for merging consecutive operations on one element (§5.3) */
  target?(args: Record<string, unknown>): string;
}

// ---------------------------------------------------------------------------------------------------------------
// argument helpers

export function str(args: Record<string, unknown>, k: string): string {
  const v = args[k];
  if (typeof v !== 'string' || v === '') throw new OpError('invalid', `argument ${k} must be a non-empty string`);
  return v;
}
export function optStr(args: Record<string, unknown>, k: string): string | undefined {
  const v = args[k];
  if (v === undefined) return undefined;
  if (typeof v !== 'string') throw new OpError('invalid', `argument ${k} must be a string`);
  return v;
}
export function obj(args: Record<string, unknown>, k: string): Record<string, unknown> {
  const v = args[k];
  if (!isPlainObject(v)) throw new OpError('invalid', `argument ${k} must be a mapping`);
  return v;
}
export function strList(args: Record<string, unknown>, k: string): string[] | undefined {
  const v = args[k];
  if (v === undefined) return undefined;
  if (!Array.isArray(v) || v.some((x) => typeof x !== 'string')) throw new OpError('invalid', `argument ${k} must be a list of strings`);
  return v as string[];
}

// ---------------------------------------------------------------------------------------------------------------
// element helpers

export function entityOf(ctx: OpCtx, name: string): EntityRef {
  const e = entitiesOf(ctx.s).get(name);
  if (!e) throw new OpError('missing', `entity ${name} does not exist`, { file: `${entityDirFor(name)}/${posix.basename(entityDirFor(name))}.yaml`, path: '' });
  return e;
}

export function props(v: unknown): Record<string, unknown> {
  if (!isPlainObject(v)) throw new OpError('invalid', 'not a schema');
  if (!isPlainObject(v.properties)) v.properties = {};
  return v.properties as Record<string, unknown>;
}

export function viewFile(ctx: OpCtx, ref: string, mustExist = true): string {
  const f = viewFileFor(ctx.s, ref);
  if (!f) throw new OpError('missing', `view ${ref} does not exist`);
  if (mustExist && !ctx.has(f)) throw new OpError('missing', `view ${ref} does not exist`, { file: f, path: '' });
  return f;
}

/** The override member of a view (`allOf[1]`), created when absent. */
export function overrideOf(view: unknown): Record<string, unknown> {
  if (!isPlainObject(view) || !Array.isArray(view.allOf) || view.allOf.length < 1) throw new OpError('invalid', 'the view does not have the form allOf: [entity, override]');
  if (view.allOf.length < 2) view.allOf.push({});
  const o = view.allOf[1];
  if (!isPlainObject(o)) throw new OpError('invalid', 'the view override member is not a mapping');
  return o;
}

/** Drop empty `properties`/`required` and an empty override member. */
export function tidyView(view: Record<string, unknown>): void {
  const all = view.allOf as unknown[];
  const o = all[1];
  if (isPlainObject(o)) {
    if (isPlainObject(o.properties) && Object.keys(o.properties).length === 0) delete o.properties;
    if (Array.isArray(o.required) && o.required.length === 0) delete o.required;
    if (Object.keys(o).length === 0 && all.length === 2) all.pop();
  }
}

/** Rename a key in place, keeping its position. */
export function renameKeyInPlace(o: Record<string, unknown>, from: string, to: string): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(o)) out[k === from ? to : k] = v;
  return out;
}

/**
 * Symbolic references in inline content (§5.3): `{$view: CoreSymbol/read}`, `{$entity: CoreSymbol}`,
 * `{$schema: Name}`, `{$shared: errors/CpError}` become relative `$ref`s from `file`. They are resolved when the
 * operation is applied, so they follow renames and moves made meanwhile.
 */
export function resolveSymbols(s: TreeState, file: string, v: unknown): unknown {
  if (Array.isArray(v)) return v.map((x) => resolveSymbols(s, file, x));
  if (!isPlainObject(v)) return v;
  const sym = (k: string) => typeof v[k] === 'string' ? (v[k] as string) : undefined;
  let target: string | undefined;
  let key: string | undefined;
  if ((key = sym('$view'))) { target = viewFileFor(s, key); if (!target || !s.files.has(target)) throw new OpError('missing', `view ${key} does not exist`); }
  else if ((key = sym('$entity'))) { const e = entitiesOf(s).get(key); if (!e) throw new OpError('missing', `entity ${key} does not exist`); target = e.file; }
  else if ((key = sym('$schema'))) { target = schemaFileFor(s, key); if (!target) throw new OpError('missing', `schema ${key} does not exist`); }
  else if ((key = sym('$shared'))) { target = `shared/${key}.yaml`; if (!s.files.has(target)) throw new OpError('missing', `shared file ${key} does not exist`); }
  const out: Record<string, unknown> = {};
  if (target) out.$ref = relRef(file, target);
  for (const [k, x] of Object.entries(v)) {
    if (target && (k === '$view' || k === '$entity' || k === '$schema' || k === '$shared')) continue;
    out[k] = resolveSymbols(s, file, x);
  }
  return out;
}

/** `null` in a partial mapping deletes the key. */
export function applyPartial(target: Record<string, unknown>, set: Record<string, unknown>): void {
  for (const [k, v] of Object.entries(set)) {
    if (v === null) delete target[k];
    else target[k] = clone(v);
  }
}

/** The partial that restores `target`'s current values for the keys of `set` (null = key was absent). */
export function restorePartial(target: Record<string, unknown>, set: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(set)) out[k] = k in target ? clone(target[k]) : null;
  return out;
}
