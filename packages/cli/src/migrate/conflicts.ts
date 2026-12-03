/**
 * Conflict blocks and resolutions of a migration (AD §9.7 step 4): `conflict:` while a rebase conflict is open (RV-020),
 * `resolutions:` afterwards, so the diff and the changelog show them. Ids are unique within each list.
 */
import { CHANGE_LISTS } from '../revision/index.ts';
import {
  childPointer,
  getProp,
  isJsonArray,
  isJsonObject,
  isString,
  optional,
  parsePointer,
  type Json,
  type JsonObject,
} from '../util/index.ts';
import type { MigrationProblem } from './format.ts';
import {
  CONFLICT_KINDS,
  RESOLUTION_TAKES,
  type ChangeLocation,
  type ConflictBlock,
  type ConflictKind,
  type Resolution,
  type ResolutionTake,
} from './types.ts';

const CONFLICT_FIELDS = [
  'id',
  'kind',
  'file',
  'path',
  'change',
  'base',
  'target',
  'migration',
  'targetMigration',
  'endpoints',
  'note',
];
const RESOLUTION_FIELDS = ['id', 'kind', 'file', 'path', 'take', 'value', 'targetMigration', 'note'];
const LOCATION_LISTS: readonly ChangeLocation['list'][] = [...CHANGE_LISTS, 'new', 'delete'];

function text(object: JsonObject, key: string): string | undefined {
  const value = getProp(object, key);
  return isString(value) && value !== '' ? value : undefined;
}

function kindOf(object: JsonObject): ConflictKind | undefined {
  const value = getProp(object, 'kind');
  return CONFLICT_KINDS.find((kind) => kind === value);
}

function takeOf(object: JsonObject): ResolutionTake | undefined {
  const value = getProp(object, 'take');
  return RESOLUTION_TAKES.find((take) => take === value);
}

function natural(value: Json | undefined): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : undefined;
}

function locationOf(value: Json | undefined): ChangeLocation | undefined {
  if (!isJsonObject(value)) return undefined;
  const group = natural(getProp(value, 'group'));
  const index = natural(getProp(value, 'index'));
  const raw = getProp(value, 'list');
  const list = LOCATION_LISTS.find((name) => name === raw);
  if (group === undefined || index === undefined || list === undefined) return undefined;
  return { group, list, index };
}

function endpointsOf(value: Json | undefined): readonly string[] | undefined | false {
  if (value === undefined) return undefined;
  return isJsonArray(value) && value.every(isString) ? value.filter(isString) : false;
}

interface Common {
  readonly id: string;
  readonly kind: ConflictKind;
  readonly file: string;
  readonly path: string;
}

function common(object: JsonObject): Common | undefined {
  const id = text(object, 'id');
  const kind = kindOf(object);
  const file = text(object, 'file');
  const path = getProp(object, 'path');
  if (
    id === undefined ||
    kind === undefined ||
    file === undefined ||
    !isString(path) ||
    parsePointer(path) === undefined
  )
    return undefined;
  return { id, kind, file, path };
}

function optionalText(object: JsonObject, key: string): { readonly ok: boolean; readonly value?: string } {
  const value = getProp(object, key);
  if (value === undefined) return { ok: true };
  return isString(value) ? { ok: true, value } : { ok: false };
}

function conflictOf(value: Json): ConflictBlock | undefined {
  if (!isJsonObject(value) || Object.keys(value).some((key) => !CONFLICT_FIELDS.includes(key))) return undefined;
  const base = common(value);
  const change = locationOf(getProp(value, 'change'));
  const endpoints = endpointsOf(getProp(value, 'endpoints'));
  const target = optionalText(value, 'targetMigration');
  const note = optionalText(value, 'note');
  if (base === undefined || change === undefined || endpoints === false || !target.ok || !note.ok) return undefined;
  return {
    ...base,
    change,
    ...optional('base', getProp(value, 'base')),
    ...optional('target', getProp(value, 'target')),
    ...optional('migration', getProp(value, 'migration')),
    ...optional('targetMigration', target.value),
    ...optional('endpoints', endpoints),
    ...optional('note', note.value),
  };
}

function resolutionOf(value: Json): Resolution | undefined {
  if (!isJsonObject(value) || Object.keys(value).some((key) => !RESOLUTION_FIELDS.includes(key))) return undefined;
  const base = common(value);
  const take = takeOf(value);
  const chosen = getProp(value, 'value');
  const target = optionalText(value, 'targetMigration');
  const note = optionalText(value, 'note');
  if (
    base === undefined ||
    take === undefined ||
    (take === 'value') !== (chosen !== undefined) ||
    !target.ok ||
    !note.ok
  )
    return undefined;
  return {
    ...base,
    take,
    ...optional('value', chosen),
    ...optional('targetMigration', target.value),
    ...optional('note', note.value),
  };
}

function parseList<T extends { readonly id: string }>(
  value: Json | undefined,
  at: { readonly key: string; readonly code: 'bad-conflict' | 'bad-resolution' },
  parse: (item: Json) => T | undefined,
  problems: MigrationProblem[],
): T[] | undefined {
  if (value === undefined) return undefined;
  if (!isJsonArray(value)) {
    problems.push({ pointer: `/${at.key}`, code: 'not-list' });
    return undefined;
  }
  const ids = new Set<string>();
  return value.flatMap((item, index) => {
    const pointer = childPointer(`/${at.key}`, index);
    const parsed = parse(item);
    if (parsed === undefined) problems.push({ pointer, code: at.code });
    else if (ids.has(parsed.id)) problems.push({ pointer, code: 'duplicate-id' });
    else ids.add(parsed.id);
    return parsed === undefined ? [] : [parsed];
  });
}

/** The `conflict:` blocks of a migration value. */
export function parseConflicts(value: Json | undefined, problems: MigrationProblem[]): ConflictBlock[] | undefined {
  return parseList(value, { key: 'conflict', code: 'bad-conflict' }, conflictOf, problems);
}

/** The `resolutions:` of a migration value. */
export function parseResolutions(value: Json | undefined, problems: MigrationProblem[]): Resolution[] | undefined {
  return parseList(value, { key: 'resolutions', code: 'bad-resolution' }, resolutionOf, problems);
}
