import { describe, expect, it } from 'vite-plus/test';
import { renderChangelogMarkdown } from './changelogMarkdown.ts';
import { renderDiffMarkdown } from './diffMarkdown.ts';
import { apiChange } from './text.ts';
import type { Changelog, DiffReport, EndpointItem, ModelItem } from './types.ts';

const change = apiChange({
  class: 'non-breaking',
  action: 'add',
  keyword: 'properties',
  rule: 'property',
  pointer: '/responses/200/content/a~1b/schema/properties/x',
  context: {},
  after: { type: 'string' },
});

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
    expect(md).toContain('- Tree-only (reference and version lines, no contract change): `GET /e99`');
    expect(md).toContain('#### Document\n\n- response `200` → `x`: added (non-breaking)\n\n### 7.');
    expect(md).toContain('- model `A` → `A` (`schemas/A.yaml`): no change for generated clients.');
    expect(md).toContain('set a value `3` (none)');
    expect(md).toContain('**Warning**: 2 changes no section explains.');
    expect(md).toContain('- file `x.yaml` ``');
    expect(md).toContain('- api `` `/x`');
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
        endpoints: [{ route: 'GET /x', status: 'changed', class: 'none', changes: [change] }],
        versions: [{ route: 'GET /x', version: 'v1.1' }],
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
    expect(md).toContain('- New endpoint versions: `GET /x v1.1`');
    expect(renderChangelogMarkdown({ ...changelog, by: 'endpoint' })).toContain(
      '### `GET /x`\n\n- `v1.0` `BASELINE`\n',
    );
    expect(renderChangelogMarkdown({ ...changelog, by: 'model' })).toContain('- `v1.0` `BASELINE`\n');
  });
});
