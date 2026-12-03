/**
 * The Markdown of `aspec diff` (AD §13.1): the nine sections in order, human-readable first. Every API or repository
 * value is a code span; identical endpoint changes are shown once with the list of endpoints.
 */
import type { Finding } from '../report/index.ts';
import { canonicalJson, type Json } from '../util/index.ts';
import { capped, cell, changeMd, classMd, code, listMd, partMd, shortCommit, shownChanges, valueMd } from './md.ts';
import { inlineValues, quietFiles, schemaPlace } from './text.ts';
import type {
  DecisionItem,
  DiffReport,
  EndpointItem,
  FieldChange,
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
  const quiet = quietFiles(verdict.noApiChangeFiles);
  return [
    `**${verdict.text}**`,
    '',
    `- Highest class: ${verdict.highestClass === 'breaking' ? '**breaking**' : verdict.highestClass}`,
    `- Approval required: ${verdict.approvalRequired ? `**yes** (${reasons.join(', ')})` : 'no'}`,
    ...(quiet === '' || verdict.noApiChange ? [] : [`- No API change in ${quiet}`]),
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

/** `(non-breaking)` when both positions agree, else `(request non-breaking, response **breaking**)`. */
function fieldClasses(field: FieldChange): string {
  const { request, response } = field;
  if (request === undefined) return response === undefined ? '' : ` (response ${classMd(response)}; not in requests)`;
  if (response === undefined) return ` (request ${classMd(request)}; not in responses)`;
  return request === response
    ? ` (${classMd(request)})`
    : ` (request ${classMd(request)}, response ${classMd(response)})`;
}

/** What a field change did: the kind, except a documentation change, which says what happened (its class says the rest). */
function fieldVerb(field: FieldChange): string {
  if (field.kind === 'renamed') return field.to === undefined ? 'renamed' : `renamed to ${code(field.to)}`;
  if (field.kind !== 'documentation') return field.kind;
  if (field.before === undefined) return 'added';
  return field.after === undefined ? 'removed' : 'changed';
}

/** ` from `a` to `b`` when both values are scalars. */
function fieldValues(field: FieldChange): string {
  const { before, after } = field;
  const values =
    before === undefined || after === undefined ? undefined : inlineValues({ action: 'replace', before, after });
  return values === undefined ? '' : ` from ${code(values.before)} to ${code(values.after)}`;
}

function fieldLine(field: FieldChange): string {
  const { place, subject } = schemaPlace(field.pointer);
  const what = subject === undefined ? '' : `${partMd(subject)} `;
  return `- ${place.map(partMd).join(' → ')}: ${what}${fieldVerb(field)}${fieldValues(field)}${fieldClasses(field)}`;
}

function modelDetails(item: ModelItem): string[] {
  const fields = item.fields.map(fieldLine);
  const recorded = item.recorded.map(
    (entry) =>
      `- ${entry.cascade === true ? 'Reference updates by' : 'Recorded by'} ${code(entry.tag)} (${code(entry.version)}): ${listMd(entry.changes)}`,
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

/** Supersede links the range wrote (AD §9.6); `named` puts the endpoint first (lines shared by several endpoints). */
function linkLines(item: EndpointItem, named = false): string[] {
  const name = named ? `${code(item.operationId ?? item.route)} ` : '';
  const lines = [
    ...(item.supersedes === undefined ? [] : [`new version of ${code(item.supersedes)}`]),
    ...(item.supersededBy === undefined ? [] : [`superseded by ${code(item.supersededBy)}`]),
  ];
  return lines.map((line) => `- ${name === '' ? line.charAt(0).toUpperCase() + line.slice(1) : `${name}${line}`}`);
}

/** A new endpoint version's differences from the endpoint it supersedes. */
export function againstLines(item: Pick<EndpointItem, 'supersedes' | 'againstSuperseded'>, indent = ''): string[] {
  const changes = item.againstSuperseded ?? [];
  const name = code(item.supersedes ?? '');
  return capped(
    changes.map((change) => `${indent}- Against ${name}: ${changeMd(change)}`),
    'changes',
  );
}

function endpointBody(item: EndpointItem): string[] {
  return [
    ...linkLines(item),
    ...againstLines(item),
    ...capped(
      shownChanges(item.status, item.changes).map((change) => `- ${changeMd(change)}`),
      'changes',
    ),
    ...(item.groups.length === 0 ? [] : [`- Groups: ${listMd(item.groups)}`]),
  ];
}

/** The `x-aspec-versions` lines the range wrote: per version for one endpoint, per endpoint and version for several. */
function versionsLine(items: readonly EndpointItem[], named = items.length > 1): string[] {
  const lines = items.flatMap((item) =>
    item.versions.map((line) => {
      const name = named ? `${code(item.operationId ?? item.route)} ` : '';
      return `${name}${code(line.version)} (${code(line.tag)})`;
    }),
  );
  return lines.length === 0 ? [] : [`- Revisions: ${lines.slice(0, 20).join(', ')}${lines.length > 20 ? ', ...' : ''}`];
}

/** Endpoints with the same change list are rendered once with all their routes. */
function collapse(items: readonly EndpointItem[]): EndpointItem[][] {
  const groups = new Map<string, EndpointItem[]>();
  for (const item of items) {
    const key = canonicalJson([
      item.status,
      item.class,
      item.changes.map((change) => change.text),
      item.groups,
      item.supersedes ?? null,
      item.supersededBy ?? null,
    ]);
    const found = groups.get(key);
    if (found === undefined) groups.set(key, [item]);
    else found.push(item);
  }
  return [...groups.values()];
}

/** `deprecated, risky`; a deprecated endpoint whose worst change is the deprecation says it once. */
function statusAndClass(item: EndpointItem): string {
  return item.status === item.class ? item.status : `${item.status}, ${classMd(item.class)}`;
}

function endpointBlock(items: readonly EndpointItem[]): string[] {
  const [first] = items;
  /* v8 ignore next -- collapse never yields an empty group */
  if (first === undefined) return [];
  const titles = items.slice(0, 20).map(endpointTitle).join(', ');
  const count = items.length === 1 ? '' : `${items.length} endpoints: `;
  const more = items.length > 20 ? `, and ${items.length - 20} more` : '';
  const body = [...endpointBody(first), ...versionsLine(items)];
  const heading = `#### ${count}${titles}${more}: ${statusAndClass(first)}`;
  return body.length === 0 ? [heading] : [heading, '', ...body];
}

function quietLines(diff: DiffReport): string[] {
  const quiet = diff.endpoints.filter((item) => item.changes.length === 0);
  const names = (status: string): string[] =>
    quiet.filter((item) => item.status === status).map((item) => item.operationId ?? item.route);
  const tree = names('tree-only');
  const files = names('files-only');
  return [
    ...(tree.length === 0 ? [] : [`- No API change, only version and reference updates: ${listMd(tree)}`]),
    ...(files.length === 0 ? [] : [`- Changed files, not classified (a side does not bundle): ${listMd(files)}`]),
    ...quiet.flatMap((item) => linkLines(item, true)),
    ...versionsLine(quiet, true),
  ];
}

function documentLines(diff: DiffReport): string[] {
  const { document } = diff;
  // a route index update alone is derived from the endpoints listed above: no document change to show
  if (document === undefined || (document.changes.length === 0 && document.files.length === 0)) return [];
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
  // 'none': this diff does not change the decided file (the target's value kept); "(none)" read as a missing value
  const effect = item.class === 'none' ? 'no API change' : classMd(item.class);
  const source =
    item.targetMigration === undefined ? '' : `; the target's change came from ${code(item.targetMigration)}`;
  return `- ${code(item.migration)} ${code(item.conflict)} (${item.kind}) ${where}: ${TAKES[item.take]}${value} (${effect})${source}${note}`;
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
