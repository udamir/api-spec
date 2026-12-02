/**
 * What the CLI knows beyond its commands: the rule sets of every module and the JSON Schemas it ships.
 *
 * Hooks for later modules:
 * - a module that reports findings exports its `RuleDef[]` and adds it to `RULE_SETS`;
 * - the model layer adds `manifest` and `migration` to `SCHEMAS`; `aspec rules` then offers `--manifest-schema` and
 *   `--migration-schema` (one option `--<name>-schema` per entry, AD §11.1).
 */
import { CORE_RULES, REPORT_SCHEMA, createRuleRegistry, type RuleDef, type RuleRegistry } from '../report/index.ts';
import type { JsonObject } from '../util/index.ts';

/** JSON Schemas by name, printed by `aspec rules --<name>-schema`. */
export type SchemaCatalog = Readonly<Record<string, JsonObject>>;

export const RULE_SETS: readonly (readonly RuleDef[])[] = [CORE_RULES];

export const SCHEMAS: SchemaCatalog = { report: REPORT_SCHEMA };

/** The registry of every rule the CLI can report. */
export function cliRegistry(sets: readonly (readonly RuleDef[])[] = RULE_SETS): RuleRegistry {
  return createRuleRegistry(sets.flat());
}
