/**
 * S1 of the scenario (test/e2e/SCENARIO.md): five tickets cut from the S0 commit before any of them merges, each in its
 * own clone of `origin.git` with the merge driver installed, each written the way the scenario's table says. Every
 * step runs the built CLI with a JSON report under `reports/s1/<tag>/`, asserts its exit code as it runs and is recorded
 * for the tests; the work is committed and the ticket branch pushed (prepared later by the merge queue, S2).
 */
import { expect } from 'vite-plus/test';
import { editFile, readText, removePath, replaceOnce, writeText } from './edit.ts';
import type { GitRepo } from './git.ts';
import { describeRun } from './process.ts';
import type { AspecRun, Workspace } from './workspace.ts';

export type TicketId = 'T1' | 'T2' | 'T3' | 'T4' | 'T5';

export interface Ticket {
  readonly id: TicketId;
  /** The tag, also the branch name */
  readonly tag: string;
  readonly title: string;
  /** How the migration was written (SCENARIO.md table, "Written by") */
  readonly how: string;
  readonly repo: GitRepo;
  /** Every CLI step by name, in the order run */
  readonly steps: ReadonlyMap<string, AspecRun>;
  /** The migration file as committed in S1 */
  readonly migration: string;
  /** The ticket commit pushed in S1 */
  readonly commit: string;
}

/** The tickets in merge order. */
export const TICKETS: readonly { id: TicketId; tag: string; title: string; how: string }[] = [
  { id: 'T1', tag: 'SHOP-101', title: 'Order tracking number', how: 'hand-edited migration + fix' },
  { id: 'T2', tag: 'SHOP-102', title: 'Stock movement history', how: 'tree edit (new files) + capture' },
  { id: 'T3', tag: 'SHOP-103', title: 'Customer loyalty tier and delivery instructions', how: 'tree edit + capture' },
  {
    id: 'T4',
    tag: 'SHOP-104',
    title: 'Customer comment and warehouse postal code',
    how: 'tree edit + capture --rename',
  },
  {
    id: 'T5',
    tag: 'SHOP-105',
    title: 'Order confirmations need an e-mail address',
    how: 'hand-edited migration (new: true, from: after RV-006)',
  },
];

/** A ticket in progress: its clone and the steps run so far. */
export class TicketWork {
  readonly steps = new Map<string, AspecRun>();
  readonly ws: Workspace;
  readonly repo: GitRepo;
  readonly tag: string;
  readonly file: string;

  constructor(ws: Workspace, repo: GitRepo, tag: string) {
    this.ws = ws;
    this.repo = repo;
    this.tag = tag;
    this.file = `migrations/${tag}.yaml`;
  }

  /** `aspec <args>` in the clone with a JSON report `s1/<tag>/<name>.json` (plus `extra` targets); asserts the exit. */
  async run(
    name: string,
    args: readonly string[],
    exit: number,
    extra: Record<string, string> = {},
  ): Promise<AspecRun> {
    if (this.steps.has(name)) throw new Error(`step ${name} of ${this.tag} ran twice`);
    const reports = { json: `s1/${this.tag}/${name}.json`, ...extra };
    const run = await this.ws.aspec(args, { in: this.repo, reports });
    expect(run.exitCode, describeRun(run)).toBe(exit);
    this.steps.set(name, run);
    return run;
  }

  migrationText(): Promise<string> {
    return readText(this.repo, this.file);
  }

  /** Hand-edits the migration file. */
  editMigration(edit: (text: string) => string): Promise<void> {
    return editFile(this.repo, this.file, edit);
  }
}

/** The groups a hand-written migration starts with: `migration new` writes `changes: []`. */
function withChanges(text: string, groups: string): string {
  return replaceOnce(text, 'changes: []\n', `changes:\n${groups}`);
}

const T1_GROUPS = `  - file: schemas/Order.yaml
    add:
      - path: /properties/trackingNumber
        value:
          description: Tracking number of the parcel, set when the order ships
          type: string
  - file: api/orders/createOrder.yaml
    add:
      - path: /requestBody/content/application~1json/schema/properties
        value:
          trackingNumber: false
  - file: api/products/deleteProduct.yaml
    add:
      - path: /summary
        value: Remove a product
        note: OA-011, imported with the contract
`;

/** T1: a hand-edited migration (the base schema, the request projection, the imported OA-011), then `fix`. */
async function writeT1(work: TicketWork): Promise<void> {
  await work.run('new', ['migration', 'new', work.tag, TICKETS[0]?.title ?? ''], 0);
  await work.editMigration((text) => withChanges(text, T1_GROUPS));
  await work.run('apply', ['migration', 'apply'], 0);
  await work.run('fix-plan', ['fix', '--plan'], 0);
  await work.run('fix-write', ['fix', '--write'], 0);
  await work.run('check', ['check'], 0);
}

const STOCK_MOVEMENT_KIND = `v1.0:
  description: Why the stock level of a product changed
  type: string
  enum:
    - delivery
    - sale
    - return
    - correction
`;

/** A new endpoint as a developer writes it: references without version fragments, no derived values. */
const STOCK_HISTORY = `x-aspec-endpoint: GET /api/v1/stock/{sku}/history
summary: List the stock movements of a product
description: Lists the movements of the product's stock, most recent first.
tags:
  - stock
parameters:
  - name: sku
    in: path
    description: The product
    required: true
    schema:
      $ref: ../../../types/Sku.yaml
  - name: limit
    in: query
    description: Maximum number of movements
    schema:
      type: integer
      minimum: 1
      maximum: 100
      default: 20
responses:
  '200':
    description: The stock movements, most recent first
    content:
      application/json:
        schema:
          type: array
          items:
            type: object
            required:
              - kind
              - delta
              - at
            properties:
              kind:
                $ref: ../../../types/StockMovementKind.yaml
              delta:
                description: Units added (positive) or removed (negative)
                type: integer
              at:
                description: When the movement happened
                type: string
                format: date-time
  '404':
    description: No product with this SKU
    content:
      application/json:
        schema:
          $ref: ../../../schemas/errors/Error.yaml
`;

/** T2: new files written in the tree, then `migration capture`. */
async function writeT2(work: TicketWork): Promise<void> {
  await work.run('new', ['migration', 'new', work.tag, TICKETS[1]?.title ?? ''], 0);
  await writeText(work.repo, 'types/StockMovementKind.yaml', STOCK_MOVEMENT_KIND);
  await writeText(work.repo, 'api/stock/history/getStockHistory.yaml', STOCK_HISTORY);
  await work.run('capture', ['migration', 'capture'], 0);
  await work.run('check', ['check'], 0);
}

const NOTE_DESCRIPTION = '    note:\n      description: Note from the customer\n';

function noteDescription(text: string, description: string): string {
  return replaceOnce(text, NOTE_DESCRIPTION, `    note:\n      description: ${description}\n`);
}

const CUSTOMER_PHONE = `        phone:
          description: Phone number for the courier
          type:
            - string
            - 'null'
`;

const LOYALTY_TIER = `        loyaltyTier:
          description: Loyalty programme tier of the customer when the order was placed
          type: string
          enum:
            - bronze
            - silver
            - gold
`;

/** T3: the inline `Customer` and `Order.note` edited in `schemas/Order.yaml`, then `capture`. */
async function writeT3(work: TicketWork): Promise<void> {
  await work.run('new', ['migration', 'new', work.tag, TICKETS[2]?.title ?? ''], 0);
  await editFile(work.repo, 'schemas/Order.yaml', (text) =>
    noteDescription(replaceOnce(text, CUSTOMER_PHONE, `${CUSTOMER_PHONE}${LOYALTY_TIER}`), 'Delivery instructions'),
  );
  await work.run('capture', ['migration', 'capture'], 0);
  await work.run('check', ['check'], 0);
}

export const WAREHOUSE_RENAME = 'schemas/Warehouse.yaml#/properties/zip=postalCode';

/** T4: `Order.note` and the public model `Warehouse` edited; capture shows the rename hint, `--rename` records it. */
async function writeT4(work: TicketWork): Promise<void> {
  await work.run('new', ['migration', 'new', work.tag, TICKETS[3]?.title ?? ''], 0);
  await editFile(work.repo, 'schemas/Order.yaml', (text) => noteDescription(text, 'Free-text customer comment'));
  await editFile(work.repo, 'schemas/Warehouse.yaml', (text) => replaceOnce(text, '    zip:\n', '    postalCode:\n'));
  await work.run('capture', ['migration', 'capture'], 0);
  await work.run('capture-rename', ['migration', 'capture', '--rename', WAREHOUSE_RENAME], 0);
  await work.run('check', ['check'], 0);
}

const BAD_REQUEST = "  '400':\n    x-aspec-response: BadRequest\n";

const CONFLICT_RESPONSE = `  '409':
    description: An order with the same customer reference was placed already
    content:
      application/json:
        schema:
          $ref: ../../schemas/Missing.yaml#/v1.0
`;

/** T5, broken reference: a captured `$ref` to a missing file is RF-002; the author fixes the migration. */
async function brokenReference(work: TicketWork): Promise<void> {
  await editFile(work.repo, 'api/orders/createOrder.yaml', (text) =>
    replaceOnce(text, BAD_REQUEST, `${CONFLICT_RESPONSE}${BAD_REQUEST}`),
  );
  await work.run('capture-missing', ['migration', 'capture'], 1);
  await work.run('check-missing', ['check'], 1);
  await work.editMigration((text) =>
    replaceOnce(text, '../../schemas/Missing.yaml', '../../schemas/errors/Error.yaml'),
  );
  await work.run('apply-edited', ['migration', 'apply'], 1);
  await work.run('apply-fixed', ['migration', 'apply', '--discard', 'api/orders/createOrder.yaml'], 0);
  await work.run('check-fixed', ['check'], 0);
}

export const VIOLATION_FILES = ['types/OrderSnapshot.yaml', 'api/orders/archive/archiveOrder.yaml'] as const;

/** T5, rule violations: a type copied from `OrderId` that references a schema, and an endpoint copied from `cancelOrder`. */
async function ruleViolations(work: TicketWork): Promise<void> {
  const type = await readText(work.repo, 'types/OrderId.yaml');
  await writeText(
    work.repo,
    VIOLATION_FILES[0],
    replaceOnce(
      type,
      '  description: Identifier of an order, assigned by the server\n  type: string\n  format: uuid\n  examples:\n    - 3f6c2a9e-8d41-4b7e-9a51-0c2f5e7d1b84\n',
      '  description: An order as it was when it was archived\n  $ref: ../schemas/Order.yaml#/v1.0\n',
    ),
  );
  let endpoint = await readText(work.repo, 'api/orders/cancel/cancelOrder.yaml');
  endpoint = replaceOnce(endpoint, '{orderId}/cancel\n', '{orderId}/archive\n');
  endpoint = replaceOnce(
    endpoint,
    'summary: Cancel an order\ndescription: Cancels an order that has not been shipped yet. Payments are refunded.\n',
    'summary: Archive an order\n',
  );
  endpoint = replaceOnce(
    endpoint,
    '        x-aspec-schema: CancelRequest\n        description: Why the order is cancelled\n',
    '        $id: https://shop.example.com/schemas/archive-request\n        description: Why the order is archived\n',
  );
  endpoint = replaceOnce(endpoint, "  '204':\n    description: The order was cancelled\n", '');
  await writeText(work.repo, VIOLATION_FILES[1], endpoint);
  await work.run('capture-violations', ['migration', 'capture'], 1);
  await work.run('check-violations', ['check'], 1, {
    md: `s1/${work.tag}/check-violations.md`,
    sarif: `s1/${work.tag}/check-violations.sarif`,
  });
  await work.run('fix-plan-violations', ['fix', '--plan'], 1);
  for (const path of VIOLATION_FILES) await removePath(work.repo, path);
  await removePath(work.repo, 'api/orders/archive');
  await work.run('capture-removed', ['migration', 'capture'], 0);
  await work.run('check-removed', ['check'], 0);
}

/** T5, unrecorded change: a generated file edited without capture. */
async function unrecordedChange(work: TicketWork): Promise<void> {
  await editFile(work.repo, 'api/customers/getCustomer.yaml', (text) =>
    replaceOnce(text, 'summary: Get a customer account\n', 'summary: Read a customer account\n'),
  );
  await work.run('check-unrecorded', ['check'], 1);
  await work.run('apply-unrecorded', ['migration', 'apply'], 1);
  await work.run('apply-discard', ['migration', 'apply', '--discard', 'api/customers/getCustomer.yaml'], 0);
  await work.run('check-discarded', ['check'], 0);
}

const CREATE_ORDER_ADD = '  - file: api/orders/createOrder.yaml\n    add:\n';
const REQUIRE_EMAIL = `      - path: /requestBody/content/application~1json/schema/required
        value:
          - customerEmail
`;
const DEPRECATE = `      - path: /deprecated
        value: true
`;
const V2_GROUP = `  - file: api/orders/createOrderV2.yaml
    new: true
    from: api/orders/createOrder.yaml
    update:
      - path: /x-aspec-endpoint
        value: POST /api/v2/orders
    add:
${REQUIRE_EMAIL}`;

/** T5, the breaking change: written by hand, refused with RV-006, moved to a new endpoint version. */
async function breakingChange(work: TicketWork): Promise<void> {
  await work.editMigration((text) => replaceOnce(text, CREATE_ORDER_ADD, `${CREATE_ORDER_ADD}${REQUIRE_EMAIL}`));
  await work.run('apply-breaking', ['migration', 'apply'], 1);
  await work.editMigration((text) => `${replaceOnce(text, REQUIRE_EMAIL, DEPRECATE)}${V2_GROUP}`);
  await work.run('apply-versioned', ['migration', 'apply'], 0);
  await work.run('check', ['check'], 0);
}

async function writeT5(work: TicketWork): Promise<void> {
  await work.run('new', ['migration', 'new', work.tag, TICKETS[4]?.title ?? ''], 0);
  await brokenReference(work);
  await ruleViolations(work);
  await unrecordedChange(work);
  await breakingChange(work);
}

const WRITERS: Readonly<Record<TicketId, (work: TicketWork) => Promise<void>>> = {
  T1: writeT1,
  T2: writeT2,
  T3: writeT3,
  T4: writeT4,
  T5: writeT5,
};

/**
 * Writes one ticket in a new clone: the branch from `origin/master` (its upstream), the merge driver installed, the
 * migration written, committed and the branch pushed.
 */
export async function writeTicket(ws: Workspace, id: TicketId): Promise<Ticket> {
  const spec = TICKETS.find((item) => item.id === id);
  if (spec === undefined) throw new Error(`unknown ticket ${id}`);
  const repo = await ws.clone(id.toLowerCase());
  await repo.branch(spec.tag, 'origin/master');
  const work = new TicketWork(ws, repo, spec.tag);
  await work.run('git-install', ['git', 'install'], 0);
  await WRITERS[id](work);
  const migration = await work.migrationText();
  const commit = await repo.commitAll(`${spec.tag}: ${spec.title}`);
  await repo.push(['origin', spec.tag]);
  return { ...spec, repo, steps: work.steps, migration, commit };
}
