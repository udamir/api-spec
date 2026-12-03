/** The default stage list of `aspec check`, in the order of AD §11.2. */
import type { Stage } from '../types.ts';
import { COPIES_STAGE } from './copies.ts';
import { ENGINE_STAGE } from './engine.ts';
import { NAMES_STAGE } from './names.ts';
import { PARSE_STAGE } from './parse.ts';
import {
  COMPOSITION_STAGE,
  HISTORY_STAGE,
  MIGRATION_FILES_STAGE,
  MIGRATION_RULES_STAGE,
  RECORDED_CHANGES_STAGE,
} from './pending.ts';
import { PROJECTIONS_STAGE } from './projections.ts';
import { REFERENCES_STAGE } from './references.ts';
import { SCHEMAS_STAGE } from './schemas.ts';
import { SHARING_STAGE } from './sharing.ts';
import { TYPE_FILES_STAGE } from './typeFiles.ts';
import { VALUES_STAGE } from './values.ts';
import { VERSIONS_STAGE } from './versions.ts';

export {
  COMPOSITION_STAGE,
  COPIES_STAGE,
  ENGINE_STAGE,
  HISTORY_STAGE,
  MIGRATION_FILES_STAGE,
  MIGRATION_RULES_STAGE,
  NAMES_STAGE,
  PARSE_STAGE,
  PROJECTIONS_STAGE,
  RECORDED_CHANGES_STAGE,
  REFERENCES_STAGE,
  SCHEMAS_STAGE,
  SHARING_STAGE,
  TYPE_FILES_STAGE,
  VALUES_STAGE,
  VERSIONS_STAGE,
};

/**
 * The stages in order: parse and migration files (1), recorded changes (2), graph rules (4: references, versions, sharing, copies, types,
 * schemas, projections, names), the lint engine (5), values, composition (6), migration and history rules (7).
 */
export const DEFAULT_STAGES: readonly Stage[] = [
  PARSE_STAGE,
  MIGRATION_FILES_STAGE,
  RECORDED_CHANGES_STAGE,
  REFERENCES_STAGE,
  VERSIONS_STAGE,
  SHARING_STAGE,
  COPIES_STAGE,
  TYPE_FILES_STAGE,
  SCHEMAS_STAGE,
  PROJECTIONS_STAGE,
  NAMES_STAGE,
  ENGINE_STAGE,
  VALUES_STAGE,
  COMPOSITION_STAGE,
  MIGRATION_RULES_STAGE,
  HISTORY_STAGE,
];

/** A stage list with `replacement` stages substituted by id (unknown ids are appended at the end). */
export function withStages(stages: readonly Stage[], replacement: readonly Stage[]): readonly Stage[] {
  const byId = new Map(replacement.map((stage) => [stage.id, stage]));
  const replaced = stages.map((stage) => byId.get(stage.id) ?? stage);
  const known = new Set(stages.map((stage) => stage.id));
  return [...replaced, ...replacement.filter((stage) => !known.has(stage.id))];
}
