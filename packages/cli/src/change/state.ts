/**
 * The rebase in progress: `.aspec/rebase.json` records the target, the old base and head, the branch, the
 * strategy, the bytes of every file the rebase may overwrite as they were before it (so `--abort` restores them), the
 * phase (`conflicts`: waiting for resolutions; `commit`: the tree is written and the commit made, the branch not yet
 * moved) and the commit. It is written in the same transaction as the files, so a crash leaves the old or the new state.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  canonicalJson,
  compileJsonSchema,
  getProp,
  isJson,
  isJsonObject,
  isString,
  sortCodePoint,
  type Json,
  type JsonObject,
} from '../util/index.ts';
import { REBASE_STATE_FILE } from '../migrate/index.ts';
import { STRATEGIES, type RebasePhase, type RebaseState, type Strategy } from './types.ts';

/** `.aspec/rebase.json`: `migration status` reads its existence to name `aspec rebase --continue` */
export const REBASE_STATE = REBASE_STATE_FILE;

const PHASES: readonly RebasePhase[] = ['conflicts', 'commit'];

/** The text of the state file. */
export function stateJson(state: RebaseState): string {
  const saved: Record<string, string | null> = {};
  for (const [path, bytes] of sortCodePoint([...state.saved], ([key]) => key))
    saved[path] = bytes === null ? null : Buffer.from(bytes).toString('base64');
  return `${canonicalJson({
    version: 1,
    phase: state.phase,
    migration: state.migration,
    target: { ref: state.target.ref, commit: state.target.commit },
    base: state.base,
    head: state.head,
    branch: state.branch,
    strategy: state.strategy,
    saved,
    ...(state.commit === undefined ? {} : { commit: state.commit }),
  })}\n`;
}

function parseJson(text: string): Json | undefined {
  try {
    const value: unknown = JSON.parse(text);
    return isJson(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

const TEXT = { type: 'string' };

/** The JSON Schema of the state file; a file that does not match is not a rebase in progress. */
export const STATE_SCHEMA: JsonObject = {
  type: 'object',
  required: ['version', 'phase', 'migration', 'target', 'base', 'head', 'branch', 'strategy', 'saved'],
  properties: {
    version: { const: 1 },
    phase: { enum: [...PHASES] },
    migration: TEXT,
    target: { type: 'object', required: ['ref', 'commit'], properties: { ref: TEXT, commit: TEXT } },
    base: TEXT,
    head: TEXT,
    branch: TEXT,
    strategy: { enum: [...STRATEGIES] },
    saved: { type: 'object', additionalProperties: { type: ['string', 'null'] } },
    commit: TEXT,
  },
};

const VALID = compileJsonSchema(STATE_SCHEMA);

/** A member already proven to be a string. */
function member(object: JsonObject, key: string): string {
  const value = getProp(object, key);
  /* v8 ignore next -- the schema proved the member a string */
  return isString(value) ? value : '';
}

function targetOf(value: JsonObject): RebaseState['target'] {
  const target = getProp(value, 'target');
  /* v8 ignore next -- the schema requires the target object */
  const pair = target !== undefined && isJsonObject(target) ? target : {};
  return { ref: member(pair, 'ref'), commit: member(pair, 'commit') };
}

function savedOf(value: JsonObject): Map<string, Uint8Array | null> {
  const saved = getProp(value, 'saved');
  /* v8 ignore next -- the schema requires an object */
  const entries = saved !== undefined && isJsonObject(saved) ? Object.entries(saved) : [];
  return new Map(
    entries.map(([path, data]) => [path, isString(data) ? new Uint8Array(Buffer.from(data, 'base64')) : null]),
  );
}

/** The state of a state file's text, `undefined` when it is not one. */
export function parseState(source: string): RebaseState | undefined {
  const value = parseJson(source);
  if (value === undefined || !isJsonObject(value) || VALID(value).length > 0) return undefined;
  const commit = getProp(value, 'commit');
  const phase: RebasePhase = member(value, 'phase') === 'commit' ? 'commit' : 'conflicts';
  const strategy: Strategy = member(value, 'strategy') === 'merge' ? 'merge' : 'rebase';
  return {
    phase,
    migration: member(value, 'migration'),
    target: targetOf(value),
    base: member(value, 'base'),
    head: member(value, 'head'),
    branch: member(value, 'branch'),
    strategy,
    saved: savedOf(value),
    ...(isString(commit) ? { commit } : {}),
  };
}

/** The rebase in progress in a working tree, `undefined` when there is none (or the file is not a state). */
export async function readState(root: string): Promise<RebaseState | undefined> {
  const text = await readFile(join(root, REBASE_STATE), 'utf8').catch(() => undefined);
  return text === undefined ? undefined : parseState(text);
}
