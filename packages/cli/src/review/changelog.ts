/**
 * `aspec changelog` (AD §13.2): rendered from the migrations in the inventory, in merge order. Each migration's change
 * is the diff from the first parent of the commit that appended its inventory line to the commit before the next
 * migration's listing commit (or the end of the range: migrations-006); an unmerged migration
 * (`--migration <tag>`) is diffed against its expected tree. Per ticket: title, endpoints changed with their class
 * (breaking first), new endpoint versions, deprecations, removals, model versions moved, recorded resolutions.
 * `--by endpoint` lists every endpoint's versions with their tickets (`x-aspec-versions`), `--by model` every model
 * file's versions with their changes (history entries).
 */
import { filesOfKind, formatRoute, type Tree } from '../layout/index.ts';
import { migrationPath, parseMigration, type Migration } from '../migrate/index.ts';
import { FsStore, GitTreeStore } from '../store/index.ts';
import { AspecError, optional, sortCodePoint } from '../util/index.ts';
import { checkRevision, type GitContext } from '../vcs/index.ts';
import { diffSides } from './diff.ts';
import { supersedeLinks } from './endpoints.ts';
import { inventoryAt, inventoryCommits, type InventoryCommit } from './history.ts';
import type { ExpectedTreeProvider } from './hooks.ts';
import { entryChanges } from './models.ts';
import { closeSideCaches, emptySide, loadRevision, loadSide, sideCaches, type Side } from './side.ts';
import {
  CHANGELOG_SCHEMA,
  type Changelog,
  type ChangelogBy,
  type ChangelogEndpoint,
  type ChangelogEntry,
  type DiffReport,
  type EndpointHistory,
  type EndpointItem,
  type ModelHistory,
  type NewEndpointVersion,
} from './types.ts';

export interface ChangelogOptions {
  /** Repository directory (the working tree holds unmerged migration files) */
  readonly cwd: string;
  /** A migration tag of the inventory, a release tag or a commit: the changelog starts after it */
  readonly from?: string;
  /** A migration tag (the changelog ends with it) or a revision (default HEAD) */
  readonly to?: string;
  /** Render one migration, merged or not */
  readonly migration?: string;
  readonly by: ChangelogBy;
  readonly expectedTree?: ExpectedTreeProvider;
}

interface Range {
  readonly revision: string;
  readonly tags: readonly string[];
  readonly from?: string;
  readonly to: string;
}

async function rangeOf(git: GitContext, options: ChangelogOptions): Promise<Range> {
  const head = await inventoryAt(git, 'HEAD');
  const to = options.to ?? 'HEAD';
  const toTag = head.includes(to);
  const revision = toTag ? 'HEAD' : checkRevision(to);
  const all = toTag ? head.slice(0, head.indexOf(to) + 1) : await inventoryAt(git, revision);
  const from = options.from;
  const before =
    from === undefined
      ? []
      : all.includes(from)
        ? all.slice(0, all.indexOf(from) + 1)
        : await inventoryAt(git, checkRevision(from));
  const known = new Set(before);
  const tags = options.migration === undefined ? all.filter((tag) => !known.has(tag)) : [options.migration];
  return { revision, tags, ...optional('from', from), to };
}

/** Sides by commit, keeping only the last one (consecutive migrations share commits). */
class SideCache {
  readonly #git: GitContext;
  #last: { readonly commit: string; readonly side: Side } | undefined;
  /** Every merged commit is loaded once: unchanged files and migration files are parsed once for all of them */
  readonly #caches = sideCaches();

  constructor(git: GitContext) {
    this.#git = git;
  }

  /** Ends the shared `cat-file` process. */
  async close(): Promise<void> {
    await closeSideCaches(this.#caches);
  }

  async get(commit: string | undefined): Promise<Side> {
    if (commit === undefined) return emptySide({ rev: 'root' });
    if (this.#last?.commit === commit) return this.#last.side;
    const side = await loadRevision(this.#git, commit, this.#caches);
    this.#last = { commit, side };
    return side;
  }
}

const CLASS_ORDER: Readonly<Record<EndpointItem['class'], number>> = {
  breaking: 0,
  risky: 1,
  deprecated: 2,
  'non-breaking': 3,
  annotation: 4,
  none: 5,
};

interface EntryInput {
  readonly tag: string;
  readonly diff: DiffReport;
  readonly migration?: Migration;
  readonly commit?: string;
  /** The change holds only this migration: everything in it is attributed to it */
  readonly single: boolean;
}

function attributed(input: EntryInput, files: readonly string[], tags: readonly string[]): boolean {
  const groups = new Set(input.migration?.changes.map((group) => group.file));
  return input.single || tags.includes(input.tag) || files.some((file) => groups.has(file));
}

function routesWith(items: readonly EndpointItem[], status: string): string[] {
  return items.filter((item) => item.status === status).map((item) => item.route);
}

/** The `x-aspec-versions` lines an endpoint item got from this migration. */
function ownVersions(item: EndpointItem, tag: string): string[] {
  return item.versions.filter((line) => line.tag === tag).map((line) => line.version);
}

function changelogEndpoint(item: EndpointItem, tag: string): ChangelogEndpoint {
  return {
    route: item.route,
    ...optional('operationId', item.operationId),
    status: item.status,
    class: item.class,
    changes: item.changes,
    versions: ownVersions(item, tag),
    ...optional('supersedes', item.supersedes),
    ...optional('supersededBy', item.supersededBy),
    ...optional('againstSuperseded', item.againstSuperseded),
  };
}

/** New endpoints created for a breaking change: added with a supersede link (AD §9.6). */
function newVersionsOf(items: readonly EndpointItem[]): NewEndpointVersion[] {
  return items.flatMap((item) =>
    item.status === 'added' && item.supersedes !== undefined
      ? [{ route: item.route, ...optional('operationId', item.operationId), supersedes: item.supersedes }]
      : [],
  );
}

/** The changelog entry of one migration from the diff of its change. */
export function entryOf(input: EntryInput): ChangelogEntry {
  const { diff, tag } = input;
  const mine = diff.endpoints.filter((item) =>
    attributed(
      input,
      item.files,
      item.versions.map((line) => line.tag),
    ),
  );
  const changed = sortCodePoint(
    mine.filter((item) => item.changes.length > 0),
    (item) => `${CLASS_ORDER[item.class]}${item.route}`,
  );
  const models = diff.models.filter(
    (item) =>
      item.move !== 'none' &&
      attributed(
        input,
        [item.file],
        item.recorded.map((entry) => entry.tag),
      ),
  );
  return {
    tag,
    ...optional('title', input.migration?.title),
    ...optional('commit', input.commit),
    partial: diff.status === 'partial',
    endpoints: changed.map((item) => changelogEndpoint(item, tag)),
    revisions: mine.flatMap((item) =>
      ownVersions(item, tag).map((version) => ({
        ...optional('operationId', item.operationId),
        route: item.route,
        version,
      })),
    ),
    newVersions: newVersionsOf(changed),
    added: routesWith(
      changed.filter((item) => item.supersedes === undefined),
      'added',
    ),
    deprecated: routesWith(changed, 'deprecated'),
    removed: routesWith(changed, 'removed'),
    models: models.map((item) => ({
      file: item.file,
      ...optional('before', item.before),
      ...optional('after', item.after),
      move: item.move,
    })),
    resolutions: diff.decisions.filter((item) => item.migration === tag),
  };
}

interface Context {
  readonly git: GitContext;
  /** The end of the range: the last migration's change ends here */
  readonly revision: string;
  readonly options: ChangelogOptions;
  readonly commits: ReadonlyMap<string, InventoryCommit>;
  readonly sides: SideCache;
}

async function mergedEntry(context: Context, tag: string, record: InventoryCommit): Promise<ChangelogEntry> {
  const base = await context.sides.get(record.parent);
  const head = await context.sides.get(record.end ?? context.revision);
  const migration = head.migrations.get(tag);
  const diff = diffSides({ base, head });
  return entryOf({
    tag,
    diff,
    commit: record.commit,
    single: record.tags.length === 1,
    ...optional('migration', migration),
  });
}

async function workingMigration(cwd: string, tag: string): Promise<Migration> {
  const path = migrationPath(tag);
  const bytes = await new FsStore(cwd).read(path);
  const migration = bytes === undefined ? undefined : parseMigration(bytes, { file: path }).migration;
  if (migration === undefined)
    throw new AspecError('missing', { rule: 'RT-002', template: 'file-missing', actual: path });
  return migration;
}

/** The change one migration makes against its base: base tree vs base tree with the migration applied. */
export async function expectedDiff(
  git: GitContext,
  input: { readonly cwd: string; readonly migration: Migration; readonly provider: ExpectedTreeProvider },
): Promise<DiffReport> {
  const store = await GitTreeStore.open(git, input.migration.base ?? 'HEAD');
  try {
    const base = await loadSide(store, { rev: input.migration.base ?? 'HEAD', commit: store.commit });
    const expected = await input.provider({ cwd: input.cwd, base: store, migration: input.migration });
    const head = await loadSide(expected, { rev: 'expected tree' });
    return diffSides({ base, head });
  } finally {
    await store.close();
  }
}

/** `--migration <tag>` of a migration that is not merged: needs the expected tree (IN-006 `not-available` without it). */
async function unmergedEntry(context: Context, tag: string): Promise<ChangelogEntry> {
  const provider = context.options.expectedTree;
  if (provider === undefined)
    throw new AspecError('config', { rule: 'IN-006', template: 'not-available', actual: '--migration' });
  const migration = await workingMigration(context.options.cwd, tag);
  const diff = await expectedDiff(context.git, { cwd: context.options.cwd, migration, provider });
  return entryOf({ tag, diff, migration, single: true });
}

async function entries(context: Context, tags: readonly string[]): Promise<ChangelogEntry[]> {
  const out: ChangelogEntry[] = [];
  for (const tag of tags) {
    const record = context.commits.get(tag);
    out.push(record === undefined ? await unmergedEntry(context, tag) : await mergedEntry(context, tag, record));
  }
  return out;
}

function titles(side: Side): (tag: string) => string | undefined {
  return (tag) => side.migrations.get(tag)?.title;
}

function inRange(range: Range, filtered: boolean): (tag: string) => boolean {
  const tags = new Set(range.tags);
  return (tag) => !filtered || tags.has(tag);
}

function endpointHistories(
  tree: Tree,
  context: { side: Side; keep: (tag: string) => boolean; entries: readonly ChangelogEntry[] },
) {
  const title = titles(context.side);
  const found = filesOfKind(tree, 'endpoint').flatMap((file): EndpointHistory[] => {
    const route = file.route === undefined ? file.path : formatRoute(file.route);
    /* v8 ignore next -- endpoint files always carry their version lines */
    const lines = file.versions ?? [];
    const versions = lines
      .filter((line) => context.keep(line.tag))
      .map((line) => {
        const entry = context.entries.find((item) => item.tag === line.tag);
        const changed = entry?.endpoints.find((item) => item.route === route);
        return {
          version: line.version,
          tag: line.tag,
          ...optional('title', title(line.tag)),
          ...optional('class', entry === undefined ? undefined : (changed?.class ?? 'none')),
        };
      });
    if (versions.length === 0) return [];
    return [{ route, ...optional('operationId', file.name), file: file.path, ...supersedeLinks(file), versions }];
  });
  return sortCodePoint(found, (item) => item.route);
}

function modelHistories(tree: Tree, context: { side: Side; keep: (tag: string) => boolean }): ModelHistory[] {
  const title = titles(context.side);
  const models = [...filesOfKind(tree, 'schema-model'), ...filesOfKind(tree, 'example-model')];
  const found = models.flatMap((file): ModelHistory[] => {
    const versions = (file.model?.history ?? [])
      .filter((record) => context.keep(record.entry.tag))
      .map((record) => ({
        version: record.version,
        tag: record.entry.tag,
        ...optional('title', title(record.entry.tag)),
        changes: entryChanges(record.entry),
      }));
    return versions.length === 0 ? [] : [{ file: file.path, versions }];
  });
  return sortCodePoint(found, (item) => item.file);
}

async function histories(
  context: Context,
  range: Range,
  list: readonly ChangelogEntry[],
): Promise<{ endpoints: EndpointHistory[]; models: ModelHistory[] }> {
  const { by } = context.options;
  if (by === 'ticket') return { endpoints: [], models: [] };
  const side = await loadRevision(context.git, range.revision);
  const { tree } = side;
  if (tree === undefined) return { endpoints: [], models: [] };
  const keep = inRange(range, context.options.from !== undefined || context.options.migration !== undefined);
  return {
    endpoints: by === 'endpoint' ? endpointHistories(tree, { side, keep, entries: list }) : [],
    models: by === 'model' ? modelHistories(tree, { side, keep }) : [],
  };
}

/** The changelog of a range (or of one migration). */
export async function buildChangelog(options: ChangelogOptions): Promise<Changelog> {
  const git: GitContext = { cwd: options.cwd };
  const range = await rangeOf(git, options);
  const commits = await inventoryCommits(git, range.revision);
  const sides = new SideCache(git);
  const context: Context = { git, options, commits, sides, revision: range.revision };
  let list: ChangelogEntry[] = [];
  try {
    if (options.by !== 'model') list = await entries(context, range.tags);
  } finally {
    await sides.close();
  }
  return {
    schema: CHANGELOG_SCHEMA,
    by: options.by,
    ...optional('from', range.from),
    to: range.to,
    entries: options.by === 'ticket' ? list : [],
    ...(await histories(context, range, list)),
  };
}
