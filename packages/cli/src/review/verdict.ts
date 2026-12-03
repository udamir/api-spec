/**
 * Section 1 (AD §13.1): endpoints added, removed and changed; the highest class; formatting-only and tree-only changes
 * counted as "no API change"; whether a code owner must approve (policy changes, major model versions, AD §13.5);
 * "initial import" for a base without a tree, "partial" when a side does not bundle.
 */
import { worstClass } from '../compare/index.ts';
import type { ChangedFile } from './files.ts';
import type { Side } from './side.ts';
import type { DocumentItem, EndpointItem, HighestClass, ModelItem, PolicyItem, Verdict } from './types.ts';

export interface VerdictInput {
  readonly base: Side;
  readonly head: Side;
  readonly files: readonly ChangedFile[];
  readonly endpoints: readonly EndpointItem[];
  readonly document?: DocumentItem;
  readonly models: readonly ModelItem[];
  readonly policy: readonly PolicyItem[];
}

function count(items: readonly EndpointItem[], ...statuses: readonly string[]): number {
  return items.filter((item) => statuses.includes(item.status)).length;
}

function highest(input: VerdictInput): HighestClass {
  const classes = [...input.endpoints.flatMap((item) => item.changes), ...(input.document?.changes ?? [])].map(
    (change) => change.class,
  );
  const worst = worstClass(classes);
  if (worst === undefined) return 'none';
  return worst === 'annotation' ? 'documentation' : worst;
}

function plural(value: number, word: string): string {
  return `${value} ${word}${value === 1 ? '' : 's'}`;
}

interface Facts {
  readonly initialImport: boolean;
  readonly partial: boolean;
  readonly highestClass: HighestClass;
  readonly endpoints: Verdict['endpoints'];
  readonly noApiChangeFiles: Verdict['noApiChangeFiles'];
}

function verdictText(facts: Facts): string {
  const { added, removed, changed, deprecated } = facts.endpoints;
  const counts = `${plural(added, 'endpoint')} added, ${removed} removed, ${changed} changed (${deprecated} deprecated)`;
  if (facts.initialImport) return `Initial import: ${plural(added, 'endpoint')} added.`;
  if (facts.partial) return 'Partial: a side does not bundle; the summary is file-level.';
  if (facts.highestClass === 'none') {
    const { formatting, treeOnly } = facts.noApiChangeFiles;
    return `No API change (${formatting} formatting-only files, ${treeOnly} tree-only endpoint files).`;
  }
  const label = facts.highestClass.charAt(0).toUpperCase() + facts.highestClass.slice(1);
  return `${label}: ${counts}.`;
}

export function verdictOf(input: VerdictInput): Verdict {
  const { endpoints } = input;
  const policyApprovalRequired = input.policy.some((item) => item.approvalRequired);
  const codeOwnerRequired = input.models.some((item) => item.codeOwner);
  const facts: Facts = {
    initialImport: input.base.info.state === 'no-tree' && input.head.tree !== undefined,
    partial: input.base.info.state === 'unbundled' || input.head.info.state === 'unbundled',
    highestClass: highest(input),
    endpoints: {
      added: count(endpoints, 'added'),
      removed: count(endpoints, 'removed'),
      changed: count(endpoints, 'changed', 'deprecated'),
      deprecated: count(endpoints, 'deprecated'),
    },
    noApiChangeFiles: {
      formatting: input.files.filter((file) => file.formattingOnly).length,
      treeOnly: count(endpoints, 'tree-only'),
    },
  };
  return {
    text: verdictText(facts),
    ...facts,
    noApiChange: facts.highestClass === 'none',
    approvalRequired: policyApprovalRequired || codeOwnerRequired,
    policyApprovalRequired,
    codeOwnerRequired,
  };
}
