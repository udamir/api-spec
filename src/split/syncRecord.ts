/**
 * Sync record and sync state (DD §6.13.12, Appendix B.1/B.2; M-59, M-66) and TR-016 (HLD §5.3), checked offline:
 * the record's JSON Schema, the `base.path` prefix against `split.baseStore.url` (plus `<name>/<source>/`), the suffix
 * against `base.sha256`, and no other files in `upstream/`. The store is never contacted.
 */
import { createRequire } from 'node:module';
import type { ValidateFunction } from 'ajv';
import { codePointCompare } from '../util/canon.ts';
import { makeFinding, type Finding } from '../report/types.ts';
import type { Tree } from '../layout/tree.ts';
import recordSchema from '../../schemas/sync-record.schema.json' with { type: 'json' };
import stateSchema from '../../schemas/sync-state.schema.json' with { type: 'json' };

export const SYNC_RECORD_SCHEMA = recordSchema;
export const SYNC_STATE_SCHEMA = stateSchema;

export interface SyncRecord {
  schema: 'apispectree-sync-record/1';
  source: string;
  input: { origin?: string; digest: string };
  base?: { path: string; sha256: string };
  splitProfile: number;
  apicliVersion: string;
  postSyncTreeDigest?: string;
  lastUpstreamChange?: { summary: { breaking: number; nonBreaking: number; annotation: number; unclassified?: number }; changes: unknown[] };
}

export interface SyncConflictEntry {
  id: string; rule: string; mg?: string; file: string; identityPath: string; state: 'open' | 'resolved';
  validTakes: ('current' | 'incoming' | 'base')[]; resolution?: Record<string, unknown>;
}

export interface SyncState {
  schema: 'apispectree-sync-state/1';
  key: string;
  inputs: { base: string | null; input: string; treeBefore: string };
  conflicts: SyncConflictEntry[];
  groups: { id: string; members: string[] }[];
  pendingRecord?: SyncRecord;
}

const require = createRequire(import.meta.url);
const Ajv2020 = require('ajv/dist/2020.js') as { default: new (opts: object) => { addSchema(s: object): unknown; getSchema(id: string): ValidateFunction | undefined } };
let ajv: { addSchema(s: object): unknown; getSchema(id: string): ValidateFunction | undefined } | undefined;
function validators(): { record: ValidateFunction; state: ValidateFunction } {
  if (!ajv) {
    ajv = new Ajv2020.default({ allErrors: true, strict: false });
    ajv.addSchema(recordSchema);
    ajv.addSchema(stateSchema);
  }
  return { record: ajv.getSchema(recordSchema.$id)!, state: ajv.getSchema(stateSchema.$id)! };
}

export interface SchemaError { path: string; message: string }

export function validateRecordValue(v: unknown): SchemaError[] {
  const f = validators().record;
  return f(v) ? [] : (f.errors ?? []).map((e) => ({ path: e.instancePath, message: e.message ?? 'invalid' }));
}

export function validateSyncState(v: unknown): SchemaError[] {
  const f = validators().state;
  return f(v) ? [] : (f.errors ?? []).map((e) => ({ path: e.instancePath, message: e.message ?? 'invalid' }));
}

const RECORD_KEYS = ['schema', 'source', 'input', 'base', 'splitProfile', 'apicliVersion', 'postSyncTreeDigest', 'lastUpstreamChange'] as const;

/** Record bytes: keys in Appendix B.1 order, two-space JSON, trailing newline. */
export function serializeSyncRecord(r: SyncRecord): string {
  const out: Record<string, unknown> = {};
  for (const k of RECORD_KEYS) if (r[k] !== undefined) out[k] = r[k];
  if (r.input) out.input = { ...(r.input.origin !== undefined ? { origin: r.input.origin } : {}), digest: r.input.digest };
  if (r.base) out.base = { path: r.base.path, sha256: r.base.sha256 };
  return JSON.stringify(out, null, 2) + '\n';
}

/** Parse a record text; returns the value or the JSON error. */
export function parseSyncRecord(text: string): { record?: SyncRecord; error?: string } {
  try { return { record: JSON.parse(text) as SyncRecord }; } catch (e) { return { error: (e as Error).message }; }
}

const docs = 'Manual: revert the edit, or run apicli split --sync again.';

/** TR-016 (offline). One finding per problem: malformed JSON, schema violation, wrong prefix, wrong suffix, extra file. */
export function validateSyncRecord(tree: Tree): Finding[] {
  const out: Finding[] = [];
  const upstreamDir = tree.repo('upstream') + '/';
  const storeUrl = tree.manifest.split.baseStore?.url?.replace(/\/+$/, '');
  const files = [...tree.files.values()].filter((f) => f.path.startsWith(upstreamDir)).sort((a, b) => codePointCompare(a.path, b.path));
  for (const f of files) {
    const rel = f.path.slice(upstreamDir.length);
    const m = /^([a-z0-9][a-z0-9-]*)\.sync\.json$/.exec(rel);
    if (!m) {
      out.push(makeFinding({ rule: 'TR-016', level: 'E', file: f.path, identityPath: 'extra-file', template: 'upstream-extra-file', text: 'upstream/ may contain only <source>.sync.json files written by apicli split.', action: 'Remove the file from upstream/.' }));
      continue;
    }
    const source = m[1]!;
    const parsed = parseSyncRecord(f.text);
    if (!parsed.record) {
      out.push(makeFinding({ rule: 'TR-016', level: 'E', file: f.path, identityPath: 'json', template: 'sync-record-malformed', text: `Sync record is not valid JSON: ${parsed.error}.`, action: docs }));
      continue;
    }
    const errs = validateRecordValue(parsed.record);
    if (errs.length) {
      const first = errs[0]!;
      out.push(makeFinding({ rule: 'TR-016', level: 'E', file: f.path, pointer: first.path, identityPath: 'schema', template: 'sync-record-schema', text: `Sync record fails its schema at ${first.path || '/'}: ${first.message}${errs.length > 1 ? ` (and ${errs.length - 1} more)` : ''}.`, actual: errs.map((e) => `${e.path || '/'} ${e.message}`), action: docs }));
      continue;
    }
    const r = parsed.record;
    if (r.source !== source) {
      out.push(makeFinding({ rule: 'TR-016', level: 'E', file: f.path, pointer: '/source', identityPath: 'source', template: 'sync-record-source', text: `Sync record source ${r.source} does not match its file name ${source}.`, actual: r.source, expected: source, action: docs }));
    }
    if (!r.base) continue;
    if (!storeUrl) {
      out.push(makeFinding({ rule: 'TR-016', level: 'E', file: f.path, pointer: '/base/path', identityPath: 'prefix', template: 'sync-record-no-store', text: 'Sync record has a base but the manifest has no split.baseStore.url.', action: docs }));
    } else {
      const prefix = `${storeUrl}/${tree.manifest.name}/${r.source}/`;
      if (!r.base.path.startsWith(storeUrl + '/')) {
        out.push(makeFinding({ rule: 'TR-016', level: 'E', file: f.path, pointer: '/base/path', identityPath: 'prefix', template: 'sync-record-prefix', text: 'Sync record base path does not start with split.baseStore.url.', actual: r.base.path, expected: storeUrl + '/', action: docs }));
      } else if (!r.base.path.startsWith(prefix) || r.base.path.slice(prefix.length).includes('/')) {
        out.push(makeFinding({ rule: 'TR-016', level: 'E', file: f.path, pointer: '/base/path', identityPath: 'prefix', template: 'sync-record-path-format', text: 'Sync record base path is not <url>/<name>/<source>/<sha256>.yaml.', actual: r.base.path, expected: `${prefix}<sha256>.yaml`, action: docs }));
      }
    }
    if (!r.base.path.endsWith(`/${r.base.sha256}.yaml`)) {
      out.push(makeFinding({ rule: 'TR-016', level: 'E', file: f.path, pointer: '/base/path', identityPath: 'suffix', template: 'sync-record-suffix', text: 'Sync record base path does not end in its recorded sha256.', actual: r.base.path, expected: `…/${r.base.sha256}.yaml`, action: docs }));
    }
  }
  return out;
}
