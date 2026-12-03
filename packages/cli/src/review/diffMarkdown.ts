/**
 * The Markdown of `aspec diff` (AD §13.1): the nine sections in order, human-readable first. Every API or repository
 * value is a code span; identical endpoint changes are shown once with the list of endpoints.
 */
import type { Finding } from '../report/index.ts';
import { canonicalJson, type Json } from '../util/index.ts';
import { capped, cell, changeMd, classMd, code, listMd, shortCommit, valueMd } from './md.ts';
import type {
  DecisionItem,
  DiffReport,
  EndpointItem,
  GroupChange,
  GroupItem,
  Member,
  ModelItem,
  NodeEdit,
  PolicyItem,
  RenameItem,
  SideInfo,
} from './types.ts';

export interface DiffMarkdownOptions {
  /** The RV-016 findings of the recorded-change verification, listed first in section 2 */
  readonly findings?: readonly Finding[];
}

const STATES: Readonly<Record<SideInfo['state'], string>> = {
  tree: '',
  'no-tree': ' (no tree)',
  unbundled: ' (does not bundle)',
};

function sideMd(side: SideInfo): string {
  return `${code(side.rev)}${shortCommit(side.commit)}${STATES[side.state]}`;
}

/** Non-empty blocks separated by blank lines. */
function joinBlocks(blocks: readonly (readonly string[])[]): string[] {
  return blocks.filter((block) => block.length > 0).flatMap((block, index) => (index === 0 ? block : ['', ...block]));
}

function section(title: string, lines: readonly string[]): string {
  return [`### ${title}`, '', ...(lines.length === 0 ? ['None.'] : lines)].join('\n');
}

function verdictLines(diff: DiffReport): string[] {
  const { verdict } = diff;
  const reasons = [
    ...(verdict.policyApprovalRequired ? ['policy change'] : []),
    ...(verdict.codeOwnerRequired ? ['major model version'] : []),
  ];
  const { formatting, treeOnly } = verdict.noApiChangeFiles;
  return [
    `**${verdict.text}**`,
    '',
    `- Highest class: ${verdict.highestClass === 'breaking' ? '**breaking**' : verdict.highestClass}`,
    `- Approval required: ${verdict.approvalRequired ? `**yes** (${reasons.join(', ')})` : 'no'}`,
    ...(formatting + treeOnly > 0
      ? [`- No API change in ${formatting} formatting-only and ${treeOnly} tree-only endpoint files`]
      : []),
  ];
}

function recordedLines(diff: DiffReport, findings: readonly Finding[]): string[] {
  const { recorded } = diff.migrations;
  if (!recorded.computed) return ['- Recorded-change verification (RV-016): not computed.'];
  if (findings.length === 0) return ['- Recorded-change verification (RV-016): passed.'];
  return findings.map((finding) => {
    const { file, pointer } = finding.location;
    const where = [file, pointer].filter((part) => part !== undefined).map((part) => `${code(part)} `);
    return `- **error** ${finding.rule}: ${where.join('')}not covered by a migration.`;
  });
}

function migrationLines(diff: DiffReport, findings: readonly Finding[]): string[] {
  const items = diff.migrations.items.map(
    (item) =>
      `- ${code(item.tag)}${item.title === undefined ? '' : `: ${code(item.title)}`}${item.status === 'changed' ? ` (file changed: ${code(item.file)})` : ''}`,
  );
  return [...recordedLines(diff, findings), ...items];
}

function changeWords(before: Json | undefined, after: Json | undefined): string {
  if (before === undefined) return `added ${valueMd(after ?? null)}`;
  if (after === undefined) return `removed ${valueMd(before)}`;
  return `${valueMd(before)} → ${valueMd(after)}`;
}

function policyLine(item: PolicyItem): string {
  const approval = item.approvalRequired ? ' (approval required)' : '';
  const where = `${code(item.file)} ${code(item.pointer)}`;
  return `- ${item.area === 'marker' ? 'marker' : item.area}: ${where} ${changeWords(item.before, item.after)}${approval}`;
}

function versionMd(item: ModelItem): string {
  if (item.before === undefined) return cell(item.after ?? '');
  return item.after === undefined || item.after === item.before
    ? cell(item.before)
    : `${cell(item.before)} → ${cell(item.after)}`;
}

function modelRow(item: ModelItem): string {
  const move = item.codeOwner ? '**major**, code owner' : item.move;
  return `| ${cell(item.file)} | ${versionMd(item)} | ${move} | ${item.endpoints.length} |`;
}

function modelDetails(item: ModelItem): string[] {
  const fields = item.fields.map(
    (field) => `- ${code(field.pointer)}: ${field.kind} (request ${field.request}, response ${field.response})`,
  );
  const recorded = item.recorded.map(
    (entry) => `- Recorded by ${code(entry.tag)} (${code(entry.version)}): ${listMd(entry.changes)}`,
  );
  const lines = [
    ...(item.from === undefined ? [] : [`- Renamed from ${code(item.from)}`]),
    ...capped(fields, 'field changes'),
    ...recorded,
    ...(item.endpoints.length === 0 ? [] : [`- Reaches ${item.endpoints.length}: ${listMd(item.endpoints)}`]),
    ...(item.cascade.length === 0
      ? []
      : [`- Cascade: ${item.cascade.length} endpoint files moved their reference: ${listMd(item.cascade)}`]),
  ];
  return lines.length === 0 ? [] : [`#### ${code(item.file)}`, '', ...lines];
}

function modelLines(diff: DiffReport): string[] {
  if (diff.models.length === 0) return [];
  const table = ['| Model | Version | Move | Endpoints |', '| --- | --- | --- | --- |', ...diff.models.map(modelRow)];
  return joinBlocks([table, ...diff.models.map(modelDetails)]);
}

function memberMd(member: Member): string {
  return `${code(member.operationId ?? member.file)} ${code(member.pointer)}`;
}

function editMd(edit: NodeEdit): string {
  return `  - ${code(edit.pointer === '' ? '/' : edit.pointer)} ${changeWords(edit.before, edit.after)}`;
}

function changeBlock(label: string, change: GroupChange): string[] {
  const members = change.members.slice(0, 20).map(memberMd).join(', ');
  return [`- ${label} (${change.members.length}): ${members}`, ...capped(change.edits.map(editMd), 'edits')];
}

function groupLines(group: GroupItem): string[] {
  const kind = group.kind === 'copy' ? 'Copy group' : 'Response group';
  const lists = [
    ['Not updated', group.notUpdated],
    ['Added', group.added],
    ['Removed', group.removed],
  ] as const;
  return [
    `#### ${kind} ${code(group.name)}`,
    '',
    ...(group.change === undefined ? [] : changeBlock('Same change in', group.change)),
    ...group.diverging.flatMap((change) => changeBlock('Changed differently in', change)),
    ...lists.flatMap(([label, members]) =>
      members.length === 0 ? [] : [`- ${label} (${members.length}): ${members.slice(0, 20).map(memberMd).join(', ')}`],
    ),
  ];
}

function endpointTitle(item: EndpointItem): string {
  return `${code(item.route)}${item.operationId === undefined ? '' : ` (${code(item.operationId)})`}`;
}

function endpointBody(item: EndpointItem): string[] {
  return [
    ...capped(
      item.changes.map((change) => `- ${changeMd(change)}`),
      'changes',
    ),
    ...(item.groups.length === 0 ? [] : [`- Groups: ${listMd(item.groups)}`]),
  ];
}

function versionsLine(items: readonly EndpointItem[]): string[] {
  const lines = items.flatMap((item) =>
    item.versions.map((line) => `${code(item.operationId ?? item.route)} ${code(line.version)} (${code(line.tag)})`),
  );
  return lines.length === 0
    ? []
    : [`- New versions: ${lines.slice(0, 20).join(', ')}${lines.length > 20 ? ', ...' : ''}`];
}

/** Endpoints with the same change list are rendered once with all their routes. */
function collapse(items: readonly EndpointItem[]): EndpointItem[][] {
  const groups = new Map<string, EndpointItem[]>();
  for (const item of items) {
    const key = canonicalJson([item.status, item.class, item.changes.map((change) => change.text), item.groups]);
    const found = groups.get(key);
    if (found === undefined) groups.set(key, [item]);
    else found.push(item);
  }
  return [...groups.values()];
}

function endpointBlock(items: readonly EndpointItem[]): string[] {
  const [first] = items;
  /* v8 ignore next -- collapse never yields an empty group */
  if (first === undefined) return [];
  const titles = items.slice(0, 20).map(endpointTitle).join(', ');
  const count = items.length === 1 ? '' : `${items.length} endpoints: `;
  const more = items.length > 20 ? `, and ${items.length - 20} more` : '';
  return [
    `#### ${count}${titles}${more}: ${first.status}, ${classMd(first.class)}`,
    '',
    ...endpointBody(first),
    ...versionsLine(items),
  ];
}

function quietLines(diff: DiffReport): string[] {
  const quiet = diff.endpoints.filter((item) => item.changes.length === 0);
  const names = (status: string): string[] =>
    quiet.filter((item) => item.status === status).map((item) => item.operationId ?? item.route);
  const tree = names('tree-only');
  const files = names('files-only');
  return [
    ...(tree.length === 0 ? [] : [`- Tree-only (reference and version lines, no contract change): ${listMd(tree)}`]),
    ...(files.length === 0 ? [] : [`- Changed files, not classified (a side does not bundle): ${listMd(files)}`]),
    ...versionsLine(quiet),
  ];
}

function documentLines(diff: DiffReport): string[] {
  const { document } = diff;
  if (document === undefined) return [];
  return [
    '#### Document',
    '',
    ...capped(
      document.changes.map((change) => `- ${changeMd(change)}`),
      'changes',
    ),
    ...(document.files.length === 0 ? [] : [`- Files: ${listMd(document.files)}`]),
  ];
}

function endpointLines(diff: DiffReport): string[] {
  const changed = diff.endpoints.filter((item) => item.changes.length > 0);
  return joinBlocks([...collapse(changed).map(endpointBlock), quietLines(diff), documentLines(diff)]);
}

const RENAME_NOTES: Readonly<Record<RenameItem['kind'], string>> = {
  operation: 'operation',
  'endpoint-move': 'endpoint moved',
  model: 'model',
};

function renameLine(item: RenameItem): string {
  const files = item.fromFile === item.toFile ? code(item.toFile) : `${code(item.fromFile)} → ${code(item.toFile)}`;
  const note = item.breakingForClients ? 'generated clients change a name or path' : 'no change for generated clients';
  return `- ${RENAME_NOTES[item.kind]} ${code(item.from)} → ${code(item.to)} (${files}): ${note}.`;
}

const TAKES: Readonly<Record<DecisionItem['take'], string>> = {
  target: "took the target's value",
  migration: "kept the migration's value",
  value: 'set a value',
  drop: 'dropped the change',
};

/** One recorded resolution. */
export function decisionLine(item: DecisionItem): string {
  const value = item.value === undefined ? '' : ` ${valueMd(item.value)}`;
  const note = item.note === undefined ? '' : `; note ${code(item.note)}`;
  const where = `${code(item.file)} ${code(item.path)}`;
  return `- ${code(item.migration)} ${code(item.conflict)} (${item.kind}) ${where}: ${TAKES[item.take]}${value} (${classMd(item.class)})${note}`;
}

function unclassifiedLines(diff: DiffReport): string[] {
  if (diff.unclassified.length === 0) return [];
  const lines = diff.unclassified.map(
    (entry) => `- ${entry.kind} ${code(entry.file ?? '')} ${code(entry.pointer ?? '')}`,
  );
  return [`**Warning**: ${diff.unclassified.length} changes no section explains.`, '', ...capped(lines, 'entries')];
}

/** Sections 3 to 8 (the part of the diff the MR report shows). */
export function reviewSections(diff: DiffReport): string[] {
  return [
    section('3. Policy and provenance', diff.policy.map(policyLine)),
    section('4. Models', modelLines(diff)),
    section('5. Copy groups and response groups', joinBlocks(diff.groups.map(groupLines))),
    section('6. Endpoints', endpointLines(diff)),
    section('7. Renames and moves', diff.renames.map(renameLine)),
    section('8. Decisions', diff.decisions.map(decisionLine)),
  ];
}

export function renderDiffMarkdown(diff: DiffReport, options: DiffMarkdownOptions = {}): string {
  const findings = options.findings ?? [];
  const header = ['## API diff', '', `Base ${sideMd(diff.base)} → head ${sideMd(diff.head)}: ${diff.status}.`].join(
    '\n',
  );
  const blocks = [
    header,
    section('1. Verdict', verdictLines(diff)),
    section('2. Migrations', migrationLines(diff, findings)),
    ...reviewSections(diff),
    section('9. Unclassified', unclassifiedLines(diff)),
  ];
  return `${blocks.join('\n\n')}\n`;
}
