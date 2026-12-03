/**
 * The lint engine stage (AD §11.2 step 5): Redocly lints the assembled document; every problem of a mapped Redocly rule
 * becomes a finding of its aspec rule (OA-*, and the engine-backed SC and EX rules) at the tree file, pointer and line
 * the origin index gives. Problems of rules aspec does not map (such as a refused reference) are dropped.
 */
import type { Assembled } from '../../assemble/index.ts';
import type { Tree } from '../../layout/index.ts';
import type { Finding } from '../../report/index.ts';
import { getProp, isJsonArray, isJsonObject, isString, type Json } from '../../util/index.ts';
import { BY_REDOCLY_ID, ENGINE_MAP } from '../engineRules.ts';
import { originLocation, treeFinding } from '../finding.ts';
import { cached } from '../cache.ts';
import { lintAssembled, type EngineProblem } from '../redocly.ts';
import { PARSED_TREE, RESOLVED_REFERENCES } from '../requirements.ts';
import type { Stage } from '../types.ts';

function problemFinding(tree: Tree, assembled: Assembled, problem: EngineProblem): Finding[] {
  const rule = BY_REDOCLY_ID.get(problem.code);
  if (rule === undefined) return [];
  return [
    treeFinding(tree, rule.id, {
      template: 'engine',
      vars: { code: problem.code },
      ...originLocation(assembled, problem.pointer),
      actual: { engineRule: problem.code, message: problem.message, pointer: problem.pointer },
    }),
  ];
}

function problemOf(value: Json): EngineProblem | undefined {
  if (!isJsonObject(value)) return undefined;
  const [code, pointer, message] = [getProp(value, 'code'), getProp(value, 'pointer'), getProp(value, 'message')];
  return isString(code) && isString(pointer) && isString(message) ? { code, pointer, message } : undefined;
}

/** The cached problems, when the entry is a list of problems. */
function cachedProblems(value: Json): readonly EngineProblem[] | undefined {
  if (!isJsonArray(value)) return undefined;
  const problems = value.flatMap((item) => {
    const problem = problemOf(item);
    return problem === undefined ? [] : [problem];
  });
  return problems.length === value.length ? problems : undefined;
}

export const ENGINE_STAGE: Stage = {
  id: 'engine',
  rules: ENGINE_MAP.map((rule) => rule.id),
  needs: [PARSED_TREE, RESOLVED_REFERENCES],
  mandatory: true,
  async run(ctx) {
    const assembled = ctx.assembled();
    const problems = await cached(
      ctx.cache,
      { kind: 'engine', input: assembled.document },
      {
        compute: () => lintAssembled(assembled.document),
        accept: cachedProblems,
        store: (list) => list.map((problem) => ({ ...problem })),
      },
    );
    return { findings: problems.flatMap((problem) => problemFinding(ctx.tree, assembled, problem)) };
  },
};
