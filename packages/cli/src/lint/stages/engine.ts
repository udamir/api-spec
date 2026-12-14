/**
 * The lint engine stage: `@api-spec/lint` lints the assembled document with Redocly's rules (`../engine.ts`); every
 * problem of a mapped Redocly rule becomes a finding of its aspec rule (OA-*, and the engine-backed SC and EX rules) at
 * the tree file, pointer and line the origin index gives. Problems of rules aspec does not map (such as a refused
 * reference) are dropped. A problem of a whole Path Item (path shape, OA-005), which the assembler generates from the
 * endpoint markers, is located at the `x-aspec-endpoint` of the path's first endpoint file, the others related.
 */
import type { Assembled, Origin } from '../../assemble/index.ts';
import type { Tree } from '../../layout/index.ts';
import { HTTP_METHODS } from '../../oas/index.ts';
import type { Finding, FindingInput, RelatedLocation } from '../../report/index.ts';
import {
  childPointer,
  getAtPointer,
  getProp,
  isJsonArray,
  isJsonObject,
  isString,
  type Json,
} from '../../util/index.ts';
import { BY_REDOCLY_ID, ENGINE_MAP } from '../engineRules.ts';
import { originLocation, treeFinding } from '../finding.ts';
import { cached } from '../cache.ts';
import { lintAssembled, type EngineProblem } from '../engine.ts';
import { PARSED_TREE, RESOLVED_REFERENCES } from '../requirements.ts';
import type { Stage } from '../types.ts';

/** A Path Item of `paths` or `webhooks`: the assembler generates it from the endpoint markers. */
const PATH_ITEM = /^\/(?:paths|webhooks)\/[^/]+$/;
const MARKER = '/x-aspec-endpoint';

/** The origins (endpoint files) of the operations of a Path Item, in method order; none for another pointer. */
function pathOperations(assembled: Assembled, pointer: string): Origin[] {
  if (!PATH_ITEM.test(pointer)) return [];
  return HTTP_METHODS.map((method) => childPointer(pointer, method))
    .filter((at) => getAtPointer(assembled.document, at) !== undefined)
    .map((at) => assembled.origins.lookup(at))
    .filter((origin): origin is Origin => origin !== undefined);
}

/** Where a problem is: its origin, or for a Path Item the markers of its endpoint files (the first one primary). */
function problemLocation(
  assembled: Assembled,
  pointer: string,
): Pick<FindingInput, 'file' | 'pointer' | 'range' | 'related'> {
  const [first, ...others] = pathOperations(assembled, pointer);
  if (first === undefined) return originLocation(assembled, pointer);
  const related: RelatedLocation[] = others.map((origin) => ({ file: origin.file, pointer: MARKER, role: 'endpoint' }));
  return { file: first.file, pointer: MARKER, ...(related.length === 0 ? {} : { related }) };
}

function problemFinding(tree: Tree, assembled: Assembled, problem: EngineProblem): Finding[] {
  const rule = BY_REDOCLY_ID.get(problem.code);
  if (rule === undefined) return [];
  return [
    treeFinding(tree, rule.id, {
      template: 'engine',
      vars: { code: problem.code },
      ...problemLocation(assembled, problem.pointer),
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
