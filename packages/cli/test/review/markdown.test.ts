import { describe, expect, it } from 'vite-plus/test';
import { renderChangelogMarkdown } from '../../src/review/changelogMarkdown.ts';
import { renderDiffMarkdown } from '../../src/review/diffMarkdown.ts';
import { apiChange } from '../../src/review/text.ts';
import type { Changelog, DiffReport, EndpointItem, ModelItem } from '../../src/review/types.ts';

const change = apiChange({
  class: 'non-breaking',
  action: 'add',
  keyword: 'properties',
  rule: 'property',
  pointer: '/responses/200/content/a~1b/schema/properties/x',
  context: {},
  after: { type: 'string' },
});

const whole = {
  class: 'non-breaking',
  action: 'add',
  keyword: 'operation',
  rule: 'operation',
  pointer: '',
  context: {},
} as const;

function endpoint(index: number, partial: Partial<EndpointItem> = {}): EndpointItem {
  return {
    id: `endpoint:GET /e${index}`,
    route: `GET /e${index}`,
    routeKey: `GET /e${index}`,
    status: 'changed',
    class: 'non-breaking',
    changes: [change],
    versions: [{ version: 'v1.1', tag: 'T-1' }],
    groups: [],
    files: [`api/e${index}.yaml`],
    ...partial,
  };
}

function model(partial: Partial<ModelItem>): ModelItem {
  return {
    id: 'model:m',
    file: 'schemas/M.yaml',
    status: 'modified',
    move: 'revision',
    codeOwner: false,
    fields: [],
    recorded: [],
    endpoints: [],
    cascade: [],
    ...partial,
  };
}

const report: DiffReport = {
  schema: 'aspec-diff/1',
  base: { rev: 'main', state: 'tree' },
  head: { rev: 'working tree', state: 'tree' },
  status: 'complete',
  verdict: {
    text: 'Non-breaking: 0 endpoints added, 0 removed, 22 changed (0 deprecated).',
    initialImport: false,
    partial: false,
    endpoints: { added: 0, removed: 0, changed: 22, deprecated: 0 },
    highestClass: 'non-breaking',
    noApiChange: false,
    noApiChangeFiles: { formatting: 0, treeOnly: 0 },
    approvalRequired: false,
    policyApprovalRequired: false,
    codeOwnerRequired: false,
  },
  migrations: {
    recorded: { computed: false, findings: 0 },
    items: [{ tag: 'T-2', file: 'migrations/sub/T-2.yaml', status: 'changed' }],
    inventoryChanged: false,
  },
  policy: [{ id: 'p', type: 'manifest', file: 'aspec.yaml', pointer: '/name', area: 'other', approvalRequired: false }],
  models: [
    model({ file: 'schemas/New.yaml', status: 'added', after: 'v1.0', move: 'new' }),
    model({ file: 'schemas/Gone.yaml', status: 'removed', before: 'v1.0', move: 'deleted' }),
    model({ file: 'schemas/Same.yaml', before: 'v1.0', after: 'v1.0', move: 'none' }),
    model({ file: 'schemas/Odd.yaml', move: 'none' }),
    model({
      file: 'schemas/Fields.yaml',
      fields: [
        { pointer: '', kind: 'changed', keyword: 'type', request: 'breaking', response: 'breaking' },
        { pointer: '/properties/a', kind: 'added', keyword: 'properties', response: 'non-breaking' },
        { pointer: '/properties/b', kind: 'added', keyword: 'properties', request: 'non-breaking' },
        {
          pointer: '/properties/c/enum/[=x]',
          kind: 'loosened',
          keyword: 'enum',
          request: 'non-breaking',
          response: 'breaking',
        },
        { pointer: '/properties/d', kind: 'changed', keyword: 'x' },
      ],
    }),
  ],
  groups: [
    {
      id: 'g',
      kind: 'response',
      name: 'R',
      diverging: [],
      notUpdated: [],
      added: [{ file: 'api/e1.yaml', pointer: '/responses/400' }],
      removed: [],
      change: {
        members: [{ file: 'api/e2.yaml', pointer: '' }],
        edits: [{ pointer: '', action: 'replace', before: 1 }],
      },
    },
  ],
  endpoints: [
    ...Array.from({ length: 22 }, (_, index) => endpoint(index)),
    endpoint(99, { status: 'tree-only', changes: [], class: 'none' }),
    endpoint(100, {
      route: 'POST /v2/e',
      operationId: 'eV2',
      status: 'added',
      supersedes: 'e',
      changes: [apiChange({ ...whole, action: 'add', after: {} })],
    }),
    endpoint(101, {
      route: 'POST /v1/e',
      operationId: 'e',
      status: 'deprecated',
      supersededBy: 'eV2',
      class: 'annotation',
      changes: [apiChange({ ...whole, pointer: '/deprecated', keyword: 'deprecated', action: 'add', after: true })],
    }),
    endpoint(102, { status: 'tree-only', changes: [], class: 'none', supersededBy: 'eV2', versions: [] }),
  ],
  document: { changes: [change], files: [] },
  renames: [
    {
      id: 'r',
      kind: 'model',
      from: 'A',
      to: 'A',
      fromFile: 'schemas/A.yaml',
      toFile: 'schemas/A.yaml',
      breakingForClients: false,
    },
  ],
  decisions: [
    {
      id: 'd',
      migration: 'T-2',
      conflict: 'k1',
      kind: 'K1',
      file: 'schemas/M.yaml',
      path: '/x',
      take: 'value',
      value: 3,
      class: 'none',
    },
  ],
  unclassified: [
    { id: 'u1', kind: 'file', file: 'x.yaml' },
    { id: 'u2', kind: 'api', pointer: '/x' },
  ],
  ledger: { files: 1, nodes: 0, api: 0, sections: {} },
};

describe('renderDiffMarkdown', () => {
  it('renders the less common shapes of every section', () => {
    const md = renderDiffMarkdown(report);
    expect(md).toContain('- `T-2` (file changed: `migrations/sub/T-2.yaml`)');
    expect(md).toContain('- other: `aspec.yaml` `/name` added `null`');
    expect(md).toContain('| `schemas/New.yaml` | `v1.0` | new | 0 |');
    expect(md).toContain('| `schemas/Gone.yaml` | `v1.0` | deleted | 0 |');
    expect(md).toContain('| `schemas/Same.yaml` | `v1.0` | none | 0 |');
    expect(md).toContain('| `schemas/Odd.yaml` | `` | none | 0 |');
    expect(md).toContain('- Same change in (1): `api/e2.yaml` ``');
    expect(md).toContain('  - `/` removed `1`');
    expect(md).toContain('- Added (1): `api/e1.yaml` `/responses/400`');
    expect(md).toContain('#### 22 endpoints: `GET /e0`');
    expect(md).toContain(', and 2 more: changed, non-breaking');
    expect(md).toContain(', ...');
    expect(md).toContain('- No API change, only version and reference updates: `GET /e99`');
    expect(md).toContain('- Revisions: `GET /e0` `v1.1` (`T-1`)');
    expect(md).toContain('- Revisions: `v1.1` (`T-1`)\n');
    expect(md).not.toContain('tree-only');
    expect(md).toContain('#### Document\n\n- response `200` → `x`: added (non-breaking)\n\n### 7.');
    expect(md).toContain('- model `A` → `A` (`schemas/A.yaml`): no change for generated clients.');
    expect(md).toContain('set a value `3` (no API change)');
    expect(md).not.toContain('(none)');
    expect(md).toContain('**Warning**: 2 changes no section explains.');
    expect(md).toContain('- file `x.yaml` ``');
    expect(md).toContain('#### `POST /v2/e` (`eV2`): added, non-breaking\n\n- New version of `e`\n- Revisions');
    expect(md).toContain('#### `POST /v1/e` (`e`): deprecated, documentation\n\n- Superseded by `eV2`\n- Revisions');
    expect(md).toContain('- `GET /e102` superseded by `eV2`\n- Revisions: `GET /e99`');
    expect(md).toContain('- schema: changed (**breaking**)');
    expect(md).toContain('- `a`: added (response non-breaking; not in requests)');
    expect(md).toContain('- `b`: added (request non-breaking; not in responses)');
    expect(md).toContain('- `c`: enum value `x` loosened (request non-breaking, response **breaking**)');
    expect(md).toContain('- `d`: changed\n');
    const quiet = renderDiffMarkdown({
      ...report,
      verdict: { ...report.verdict, noApiChangeFiles: { formatting: 1, treeOnly: 2 } },
    });
    expect(quiet).toContain(
      '- No API change in 1 reformatted file and 2 endpoint files with only version and reference updates',
    );
    expect(md).toContain('- api `` `/x`');
  });
});

describe('decision lines', () => {
  it('name the target migration whose change the conflict was with', () => {
    const md = renderDiffMarkdown({
      ...report,
      decisions: [
        {
          id: 'd',
          migration: 'T-4',
          conflict: 'k1',
          kind: 'K1',
          file: 'schemas/M.yaml',
          path: '/x',
          take: 'target',
          targetMigration: 'T-3',
          class: 'none',
        },
      ],
    });
    expect(md).toContain(
      "- `T-4` `k1` (K1) `schemas/M.yaml` `/x`: took the target's value (no API change); the target's change came from `T-3`\n",
    );
  });
});

describe('model field lines', () => {
  it('say what a documentation change did and show changed scalar values, never the class twice', () => {
    const md = renderDiffMarkdown({
      ...report,
      models: [
        model({
          fields: [
            {
              pointer: '/properties/note/description',
              kind: 'documentation',
              keyword: 'description',
              request: 'annotation',
              response: 'annotation',
              before: 'Note from the customer',
              after: 'Delivery instructions',
            },
            {
              pointer: '/properties/a/description',
              kind: 'documentation',
              keyword: 'description',
              request: 'annotation',
              response: 'annotation',
              after: 'An a',
            },
            {
              pointer: '/properties/b/description',
              kind: 'documentation',
              keyword: 'description',
              request: 'annotation',
              response: 'annotation',
              before: 'A b',
            },
            {
              pointer: '/properties/n/maxLength',
              kind: 'tightened',
              keyword: 'maxLength',
              request: 'breaking',
              response: 'non-breaking',
              before: 500,
              after: 200,
            },
            {
              pointer: '/properties/zip',
              kind: 'renamed',
              keyword: 'properties',
              to: 'postalCode',
              request: 'breaking',
              response: 'non-breaking',
            },
            { pointer: '/properties/p', kind: 'renamed', keyword: 'properties', response: 'non-breaking' },
            {
              pointer: '/properties/o',
              kind: 'changed',
              keyword: 'type',
              request: 'breaking',
              response: 'breaking',
              before: { type: 'string' },
              after: { type: 'integer' },
            },
          ],
        }),
      ],
    });
    expect(md).toContain(
      '- `note` → `description`: changed from `Note from the customer` to `Delivery instructions` (documentation)\n',
    );
    expect(md).toContain('- `a` → `description`: added (documentation)\n');
    expect(md).toContain('- `b` → `description`: removed (documentation)\n');
    expect(md).toContain(
      '- `n` → `maxLength`: tightened from `500` to `200` (request **breaking**, response non-breaking)\n',
    );
    expect(md).toContain('- `o`: changed (**breaking**)\n');
    expect(md).toContain('- `zip`: renamed to `postalCode` (request **breaking**, response non-breaking)\n');
    expect(md).toContain('- `p`: renamed (response non-breaking; not in requests)\n');
    expect(md).not.toContain('documentation (documentation)');
  });
});

describe('renderChangelogMarkdown', () => {
  const changelog: Changelog = {
    schema: 'aspec-changelog/1',
    by: 'ticket',
    to: 'HEAD',
    entries: [
      {
        tag: 'T-1',
        partial: true,
        endpoints: [{ route: 'GET /x', status: 'changed', class: 'none', changes: [change], versions: [] }],
        revisions: [
          { route: 'GET /x', version: 'v1.1' },
          { route: 'GET /y', operationId: 'getY', version: 'v1.4' },
          { route: 'GET /w', version: 'v2.1' },
        ],
        newVersions: [],
        added: [],
        deprecated: [],
        removed: [],
        models: [],
        resolutions: [],
      },
    ],
    endpoints: [{ route: 'GET /x', file: 'api/x.yaml', versions: [{ version: 'v1.0', tag: 'BASELINE' }] }],
    models: [{ file: 'schemas/M.yaml', versions: [{ version: 'v1.0', tag: 'BASELINE', changes: [] }] }],
  };

  it('renders entries without titles, operationIds or commits', () => {
    const md = renderChangelogMarkdown(changelog);
    expect(md).toContain('### `T-1` (not merged)');
    expect(md).toContain('- Partial: a side does not bundle');
    expect(md).toContain('- none: `GET /x` changed');
    expect(md).toContain('- Endpoint revisions without an API change: `getY v1.4`, `GET /w v2.1`');
    expect(md).not.toContain('New endpoint versions');
    expect(renderChangelogMarkdown({ ...changelog, by: 'endpoint' })).toContain(
      '### `GET /x`\n\n- `v1.0` `BASELINE`\n',
    );
    expect(renderChangelogMarkdown({ ...changelog, by: 'model' })).toContain('- `v1.0` `BASELINE`\n');
  });

  it('names new endpoint versions with what they supersede, and each endpoint with its revision', () => {
    const added = apiChange({ ...whole, action: 'add', after: {} });
    const flag = apiChange({ ...whole, pointer: '/deprecated', keyword: 'deprecated', after: true });
    const entry = changelog.entries[0];
    if (entry === undefined) throw new Error('no entry');
    const md = renderChangelogMarkdown({
      ...changelog,
      entries: [
        {
          ...entry,
          partial: false,
          endpoints: [
            {
              route: 'POST /v2/x',
              operationId: 'xV2',
              status: 'added',
              class: 'non-breaking',
              changes: [added],
              versions: ['v1.0'],
              supersedes: 'x',
            },
            {
              route: 'POST /v1/x',
              operationId: 'x',
              status: 'deprecated',
              class: 'annotation',
              changes: [flag],
              versions: ['v1.3'],
              supersededBy: 'xV2',
            },
            {
              route: 'GET /z',
              status: 'changed',
              class: 'non-breaking',
              changes: [change],
              versions: ['v1.1', 'v1.2'],
            },
          ],
          revisions: [],
          newVersions: [
            { route: 'POST /v2/x', operationId: 'xV2', supersedes: 'x' },
            { route: 'POST /v3/x', supersedes: 'xV2' },
          ],
          deprecated: ['POST /v1/x'],
        },
      ],
      endpoints: [
        { route: 'POST /v2/x', operationId: 'xV2', file: 'api/xV2.yaml', supersedes: 'x', versions: [] },
        { route: 'POST /v1/x', file: 'api/x.yaml', supersededBy: 'xV2', versions: [] },
      ],
    });
    expect(md).toContain('- non-breaking: `POST /v2/x` (`xV2`) added, now `v1.0`, new version of `x`\n- documentation');
    expect(md).toContain(
      '- documentation: `POST /v1/x` (`x`) deprecated, now `v1.3`, superseded by `xV2`\n- non-breaking',
    );
    expect(md).toContain('- non-breaking: `GET /z` changed, now `v1.1`, `v1.2`\n  - response');
    expect(md).toContain('- New endpoint versions: `POST /v2/x` (`xV2`) supersedes `x`, `POST /v3/x` supersedes `xV2`');
    const byEndpoint = renderChangelogMarkdown({
      ...changelog,
      by: 'endpoint',
      endpoints: [
        { route: 'POST /v2/x', operationId: 'xV2', file: 'api/xV2.yaml', supersedes: 'x', versions: [] },
        { route: 'POST /v1/x', file: 'api/x.yaml', supersededBy: 'xV2', versions: [] },
      ],
    });
    expect(byEndpoint).toContain('### `POST /v2/x` (`xV2`)\n\n- New version of `x`');
    expect(byEndpoint).toContain('### `POST /v1/x`\n\n- Superseded by `xV2`');
  });
});
