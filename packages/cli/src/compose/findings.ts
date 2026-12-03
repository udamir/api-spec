/**
 * Findings of composition (BD-001, BD-002, BD-003) located in the tree through a caller-supplied lookup from a pointer
 * of the merged document to its tree file, so `check` and `bundle` report the same findings at the same places.
 */
import { createFinding, createRuleRegistry, type Finding, type SourceRange } from '../report/index.ts';
import { formatPointer, type Json, type JsonObject } from '../util/index.ts';
import { flattenedHierarchies, mergeDocument, type ComposeIssue, type Hierarchy } from './merge.ts';
import { BD_RULES } from './rules.ts';

/** Where a pointer of the merged document comes from in the tree, or `undefined`. */
export type Locate = (
  pointer: string,
) => { readonly file: string; readonly pointer: string; readonly range?: SourceRange } | undefined;

const REGISTRY = createRuleRegistry(BD_RULES);

function located(locate: Locate, pointer: string): { file?: string; pointer?: string; range?: SourceRange } {
  const origin = locate(pointer);
  if (origin === undefined) return { pointer };
  return { file: origin.file, pointer: origin.pointer, ...(origin.range === undefined ? {} : { range: origin.range }) };
}

function issueFinding(issue: ComposeIssue, locate: Locate): Finding {
  const actual: JsonObject = {
    code: issue.code,
    pointer: issue.pointer,
    ...(issue.keyword === undefined ? {} : { keyword: issue.keyword }),
    ...(issue.reason === undefined ? {} : { reason: issue.reason }),
    ...(issue.paths === undefined ? {} : { paths: issue.paths }),
  };
  return createFinding(REGISTRY.require(issue.rule), {
    template: issue.template,
    vars: { reason: issue.reason ?? issue.code, code: issue.code },
    ...located(locate, issue.pointer),
    actual,
  });
}

function hierarchyFinding(hierarchy: Hierarchy, locate: Locate): Finding {
  const pointer = formatPointer(['components', 'schemas', hierarchy.parent]);
  const actual: Json = { parent: hierarchy.parent, children: [...hierarchy.children] };
  return createFinding(REGISTRY.require('BD-002'), { template: 'flattened', ...located(locate, pointer), actual });
}

export interface ComposeReport {
  readonly issues: readonly ComposeIssue[];
  readonly hierarchies: readonly Hierarchy[];
  readonly locate: Locate;
}

/** The BD findings of a merge and of the hierarchies it flattens. */
export function composeFindings(input: ComposeReport): Finding[] {
  return [
    ...input.issues.map((issue) => issueFinding(issue, input.locate)),
    ...input.hierarchies.map((hierarchy) => hierarchyFinding(hierarchy, input.locate)),
  ];
}

/** `check`'s composition stage: merge the assembled document and report what the render bundle would report. */
export function checkComposition(document: JsonObject, locate: Locate): Finding[] {
  const merged = mergeDocument(document);
  return composeFindings({ issues: merged.issues, hierarchies: flattenedHierarchies(document), locate });
}
