/**
 * Tag rules (AD §6.1, RV-004): the tag of a migration matches `change.tagPattern`, is not `BASELINE`, and equals the
 * file name and the `migration` field. The tag is given explicitly to `migration new` and read from the file afterwards.
 */
import { createFinding, createRuleRegistry, type Finding } from '../report/index.ts';
import { BASELINE_TAG, RV_RULES } from '../revision/index.ts';
import { optional } from '../util/index.ts';
import { tagOfPath } from './inventory.ts';

const RV004 = createRuleRegistry(RV_RULES).require('RV-004');

export interface TagContext {
  /** `change.tagPattern` of the manifest */
  readonly tagPattern: string;
  /** Repository path of the migration file, when it has one */
  readonly file?: string;
}

function compile(pattern: string): RegExp | undefined {
  try {
    return new RegExp(pattern, 'u');
  } catch {
    return undefined;
  }
}

/** The RV-004 template a tag breaks, if any (without the file checks). */
export function tagProblem(tag: string, tagPattern: string): string | undefined {
  const pattern = compile(tagPattern);
  if (pattern === undefined) return 'invalid-pattern';
  if (tag === BASELINE_TAG) return 'baseline-reserved';
  return pattern.test(tag) ? undefined : 'tag-pattern';
}

/** RV-004 findings of a migration's tag. */
export function tagFindings(
  migration: { readonly migration: string; readonly tag: string },
  context: TagContext,
): readonly Finding[] {
  const at = (template: string, pointer: string): Finding =>
    createFinding(RV004, { template, pointer, ...optional('file', context.file), actual: migration.tag });
  const problem = tagProblem(migration.tag, context.tagPattern);
  const named = context.file === undefined ? undefined : tagOfPath(context.file);
  return [
    ...(problem === undefined ? [] : [at(problem, '/tag')]),
    ...(named !== undefined && named !== migration.tag ? [at('tag-file-name', '/tag')] : []),
    ...(migration.migration === migration.tag ? [] : [at('tag-field', '/migration')]),
  ];
}
