/** The Markdown of `aspec changelog` (AD §13.2): per ticket, per endpoint or per model. */
import { decisionLine } from './diffMarkdown.ts';
import { capped, changeMd, classMd, code, listMd, shortCommit } from './md.ts';
import type { Changelog, ChangelogEndpoint, ChangelogEntry, EndpointHistory, ModelHistory } from './types.ts';

function endpointLines(item: ChangelogEndpoint): string[] {
  const name = item.operationId === undefined ? '' : ` (${code(item.operationId)})`;
  const changes = item.changes.map((change) => `  - ${changeMd(change)}`);
  return [`- ${classMd(item.class)}: ${code(item.route)}${name} ${item.status}`, ...capped(changes, 'changes', 10)];
}

function listLine(label: string, values: readonly string[]): string[] {
  return values.length === 0 ? [] : [`- ${label}: ${listMd(values)}`];
}

/** The body of one entry (without its heading): what the MR report shows as the changelog entry. */
export function entryBody(entry: ChangelogEntry): string[] {
  const versions = entry.versions.map((line) => `${line.operationId ?? line.route} ${line.version}`);
  const models = entry.models.map(
    (item) =>
      `- Model ${code(item.file)}: ${[item.before, item.after]
        .filter((v) => v !== undefined)
        .map((v) => code(v))
        .join(' → ')} (${item.move})`,
  );
  const lines = [
    ...(entry.partial ? ['- Partial: a side does not bundle; endpoint changes are not classified.'] : []),
    ...entry.endpoints.flatMap(endpointLines),
    ...listLine('New endpoint versions', versions),
    ...listLine('Added', entry.added),
    ...listLine('Deprecated', entry.deprecated),
    ...listLine('Removed', entry.removed),
    ...models,
    ...entry.resolutions.map((item) => decisionLine(item).replace(/^- /, '- Resolution: ')),
  ];
  return lines.length === 0 ? ['- No API change.'] : lines;
}

function entryMd(entry: ChangelogEntry): string {
  const title = entry.title === undefined ? '' : `: ${code(entry.title)}`;
  const commit = entry.commit === undefined ? ' (not merged)' : shortCommit(entry.commit);
  return [`### ${code(entry.tag)}${title}${commit}`, '', ...entryBody(entry)].join('\n');
}

function endpointHistoryMd(item: EndpointHistory): string {
  const name = item.operationId === undefined ? '' : ` (${code(item.operationId)})`;
  const lines = item.versions.map((line) => {
    const title = line.title === undefined ? '' : `: ${code(line.title)}`;
    const kind = line.class === undefined ? '' : ` (${classMd(line.class)})`;
    return `- ${code(line.version)} ${code(line.tag)}${title}${kind}`;
  });
  return [`### ${code(item.route)}${name}`, '', ...lines].join('\n');
}

function modelHistoryMd(item: ModelHistory): string {
  const lines = item.versions.map((line) => {
    const title = line.title === undefined ? '' : `: ${code(line.title)}`;
    const changes = line.changes.length === 0 ? '' : ` (${listMd(line.changes, 10)})`;
    return `- ${code(line.version)} ${code(line.tag)}${title}${changes}`;
  });
  return [`### ${code(item.file)}`, '', ...lines].join('\n');
}

const BY_TITLES: Readonly<Record<Changelog['by'], string>> = {
  ticket: 'Changelog',
  endpoint: 'Changelog by endpoint',
  model: 'Changelog by model',
};

function blocksOf(changelog: Changelog): string[] {
  if (changelog.by === 'endpoint') return changelog.endpoints.map(endpointHistoryMd);
  if (changelog.by === 'model') return changelog.models.map(modelHistoryMd);
  return changelog.entries.map(entryMd);
}

export function renderChangelogMarkdown(changelog: Changelog): string {
  const from = changelog.from === undefined ? 'the start' : code(changelog.from);
  const blocks = blocksOf(changelog);
  const header = [`## ${BY_TITLES[changelog.by]}`, '', `From ${from} to ${code(changelog.to)}.`].join('\n');
  return `${[header, ...(blocks.length === 0 ? ['Nothing in the range.'] : blocks)].join('\n\n')}\n`;
}
