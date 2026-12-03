/**
 * Model files in the merge (AD §5.1): the version key is derived, so content is merged under the slot `{version}`
 * whatever version each side has, and the key itself is a derived unit decided whole (AD §12.2 step 5).
 */
import type { RootKind } from '../oas/index.ts';
import { parseVersion } from '../revision/index.ts';
import { isJsonObject, isString, objectFromEntries, type Json } from '../util/index.ts';
import { decide, sideValues, type Run } from './engine.ts';
import { VERSION_SLOT, isModelRoot, type Triple } from './places.ts';

/** The single version key of a model-shaped value. */
function versionKey(value: Json | undefined): string | undefined {
  if (!isJsonObject(value)) return undefined;
  const keys = Object.keys(value).filter((key) => parseVersion(key) !== undefined);
  return keys.length === 1 ? keys[0] : undefined;
}

function rename(value: Json | undefined, from: string | undefined, to: string): Json | undefined {
  if (!isJsonObject(value) || from === undefined) return value;
  return objectFromEntries(Object.entries(value).map(([key, item]) => [key === from ? to : key, item]));
}

export interface Slotted {
  readonly triple: Triple;
  /** The version key of each side; `undefined` when the file is not slotted */
  readonly versions?: Triple;
}

/** Each side's content under `{version}` when every present side is a model file. */
export function slotModels(triple: Triple, root: RootKind): Slotted {
  const sides = [triple.base, triple.current, triple.incoming].filter((value) => value !== undefined);
  if (!isModelRoot(root) || !sides.every((value) => versionKey(value) !== undefined)) return { triple };
  const versions = {
    base: versionKey(triple.base),
    current: versionKey(triple.current),
    incoming: versionKey(triple.incoming),
  };
  return {
    triple: {
      base: rename(triple.base, versions.base, VERSION_SLOT),
      current: rename(triple.current, versions.current, VERSION_SLOT),
      incoming: rename(triple.incoming, versions.incoming, VERSION_SLOT),
    },
    versions,
  };
}

/** The merged version key: one side moved it → taken; both moved it differently → a derived conflict. */
export function mergeVersion(run: Run, versions: Triple): string | undefined {
  const { base, current, incoming } = versions;
  let side: 'base' | 'current' | 'incoming' = 'current';
  if (current !== incoming && incoming !== base) {
    if (current === base) side = 'incoming';
    else {
      const rule = base === undefined ? 'MG-003' : 'MG-001';
      const path = `/${VERSION_SLOT}`;
      side = decide(run, { rule, path, anchor: path, values: sideValues(versions), derived: true });
    }
  }
  const version = versions[side];
  return isString(version) ? version : undefined;
}

/** The merged value with `{version}` renamed back to the merged version key. */
export function unslot(value: Json | undefined, version: string | undefined): Json | undefined {
  return version === undefined ? value : rename(value, VERSION_SLOT, version);
}
