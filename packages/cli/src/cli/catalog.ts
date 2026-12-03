/**
 * What the CLI knows beyond its commands: the rule sets of every module and the JSON Schemas it ships.
 *
 * Hooks for later modules:
 * - a module that reports findings exports its `RuleDef[]` and adds it to `RULE_SETS`;
 * - `SCHEMAS` holds the report, manifest and migration schemas; `aspec rules` offers one option `--<name>-schema` per
 *   entry (`--report-schema`, `--manifest-schema`, `--migration-schema`, AD §11.1).
 */
import { CHANGE_RULES } from '../change/index.ts';
import { BD_RULES } from '../compose/index.ts';
import { INIT_RULES } from '../init/index.ts';
import { LAYOUT_RULES, MANIFEST_SCHEMA } from '../layout/index.ts';
import { LINT_RULES } from '../lint/index.ts';
import { MERGE_RULES } from '../merge/index.ts';
import { MIGRATION_SCHEMA, MN_RULES } from '../migrate/index.ts';
import { CORE_RULES, REPORT_SCHEMA, createRuleRegistry, type RuleDef, type RuleRegistry } from '../report/index.ts';
import { RV_RULES } from '../revision/index.ts';
import { TXN_RULES } from '../txn/index.ts';
import type { JsonObject } from '../util/index.ts';

/** JSON Schemas by name, printed by `aspec rules --<name>-schema`. */
export type SchemaCatalog = Readonly<Record<string, JsonObject>>;

export const RULE_SETS: readonly (readonly RuleDef[])[] = [
  CORE_RULES,
  RV_RULES,
  LAYOUT_RULES,
  TXN_RULES,
  LINT_RULES,
  BD_RULES,
  INIT_RULES,
  MERGE_RULES,
  MN_RULES,
  CHANGE_RULES,
];

export const SCHEMAS: SchemaCatalog = { report: REPORT_SCHEMA, manifest: MANIFEST_SCHEMA, migration: MIGRATION_SCHEMA };

/** The registry of every rule the CLI can report. */
export function cliRegistry(sets: readonly (readonly RuleDef[])[] = RULE_SETS): RuleRegistry {
  return createRuleRegistry(sets.flat());
}
