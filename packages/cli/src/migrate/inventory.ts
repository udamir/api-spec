/**
 * The inventory `migrations.yaml` (AD §6.7): the applied migrations in merge order, one `$ref` line each, appended by
 * apply. A generated file (with the header). Migration files live at `migrations/<tag>.yaml`.
 */
import { createFinding, createRuleRegistry, type Finding } from '../report/index.ts';
import { INVENTORY_FILE, MIGRATIONS_FOLDER } from '../layout/index.ts';
import { writeCanonical } from '../normalize/index.ts';
import { RV_RULES } from '../revision/index.ts';
import {
  childPointer,
  getProp,
  isJsonArray,
  isJsonObject,
  isString,
  optional,
  type JsonObject,
} from '../util/index.ts';
import { parseYamlBytes } from '../yaml/index.ts';

const RV005 = createRuleRegistry(RV_RULES).require('RV-005');
const REF = /^\.\/migrations\/([^/]+)\.yaml$/;

/** The repository path of the migration of a tag. */
export function migrationPath(tag: string): string {
  return `${MIGRATIONS_FOLDER}/${tag}.yaml`;
}

/** The tag a migration path names, or `undefined` for a path outside `migrations/`. */
export function tagOfPath(path: string): string | undefined {
  const match = /^migrations\/([^/]+)\.yaml$/.exec(path);
  return match?.[1];
}

function refOf(tag: string): string {
  return `./${migrationPath(tag)}`;
}

export interface Inventory {
  /** Tags in merge order */
  readonly tags: readonly string[];
  readonly findings: readonly Finding[];
}

/** Reads the inventory; malformed entries are RV-005 `inventory` findings and are left out. */
export function parseInventory(bytes: Uint8Array, file = INVENTORY_FILE): Inventory {
  const parsed = parseYamlBytes(bytes, { file });
  if (!parsed.ok) return { tags: [], findings: parsed.findings };
  const value = parsed.value;
  const list = isJsonObject(value) ? getProp(value, 'migrations') : undefined;
  const malformed = (pointer: string): Finding =>
    createFinding(RV005, { template: 'inventory', file, pointer, ...optional('range', parsed.ranges.get(pointer)) });
  if (!isJsonArray(list)) return { tags: [], findings: [malformed(isJsonObject(value) ? '/migrations' : '')] };
  const findings: Finding[] = [];
  const tags = list.flatMap((entry, index) => {
    const ref = isJsonObject(entry) ? getProp(entry, '$ref') : undefined;
    const tag = isString(ref) ? REF.exec(ref)?.[1] : undefined;
    if (tag === undefined) findings.push(malformed(childPointer('/migrations', index)));
    return tag === undefined ? [] : [tag];
  });
  return { tags, findings };
}

/** The inventory with one more migration (a tag already listed is not listed twice). */
export function appendInventory(tags: readonly string[], tag: string): readonly string[] {
  return tags.includes(tag) ? tags : [...tags, tag];
}

/** The JSON value of the inventory. */
export function inventoryJson(tags: readonly string[]): JsonObject {
  return { migrations: tags.map((tag) => ({ $ref: refOf(tag) })) };
}

/** The canonical text of the inventory, with the generated-file header. */
export function writeInventory(tags: readonly string[]): string {
  return writeCanonical(inventoryJson(tags), 'inventory');
}
