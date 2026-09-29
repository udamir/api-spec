/**
 * TC-E31-03 fixture: the sample tree with 20 seeded findings of mixed fixability (safe fixes, manual findings with a
 * report patch or choices, and manual findings that need an edit).
 */
import { sampleTreeFiles } from '../../test/harness/sampleTree.ts';

const op = (id: string) => `api/operations/${id}/operation.yaml`;
const sch = (id: string, n: string) => `api/operations/${id}/schemas/${n}.yaml`;

function edit(files: Record<string, string>, p: string, fn: (t: string) => string): void {
  const before = files[p];
  if (before === undefined) throw new Error(`seed: no file ${p}`);
  const after = fn(before);
  if (after === before) throw new Error(`seed: edit of ${p} changed nothing`);
  files[p] = after;
}

/** Move the `properties:` block (and what follows it) before `type:` — breaks canonical field order (NM-002). */
function propsFirst(t: string): string {
  const lines = t.split('\n');
  const ti = lines.findIndex((l) => l.startsWith('type: '));
  const pi = lines.findIndex((l) => l === 'properties:');
  if (ti < 0 || pi < 0 || pi < ti) return t;
  const typeLine = lines.splice(ti, 1)[0]!;
  lines.splice(lines.length - (lines[lines.length - 1] === '' ? 1 : 0), 0, typeLine);
  return lines.join('\n');
}

export function seededTreeFiles(): Record<string, string> {
  const f = sampleTreeFiles();
  // TR-012 (N, safe) ×4: operationId equal to the folder name
  for (const id of ['v1CreateOrder', 'v1GetOrder', 'v1ListOrders', 'onOrderCreated']) edit(f, op(id), (t) => t.replace(/^summary: /m, `operationId: ${id}\nsummary: `));
  // NM-002 (N, safe) ×6: non-canonical field order
  for (const p of [sch('v1CreateOrder', 'V1CreateOrderRequest'), sch('v1CreateOrder', 'V1CreateOrderResponse'), sch('v1GetOrder', 'V1GetOrderResponse'), sch('v1ListOrders', 'V1ListOrdersResponse'), sch('onOrderCreated', 'OnOrderCreatedEvent'), 'api/shared/errors/FieldError.yaml']) edit(f, p, propsFirst);
  // TR-006 (N, safe) ×3: internal pointer spelling instead of a relative file reference
  edit(f, sch('v1ListOrders', 'V1ListOrdersResponseItem'), (t) => t.replace('../../../shared/types/Uuid.yaml', "'#/components/schemas/Uuid'"));
  edit(f, sch('v1CreateOrder', 'V1CreateOrderStatusEvent'), (t) => t.replace('../../../shared/enums/OrderStatus.yaml', "'#/components/schemas/OrderStatus'"));
  edit(f, 'api/shared/errors/Error.yaml', (t) => t.replace('../enums/ErrorCode.yaml', "'#/components/schemas/ErrorCode'"));
  // SC-011 (N, safe) ×1: implicit discriminator mapping
  edit(f, sch('v1CreateOrder', 'V1CreateOrderPayment'), (t) => t.replace(/  mapping:\n(    .*\n)+/, ''));
  // SC-013 (E, manual) ×2: defaults that violate their schema
  edit(f, op('v1ListOrders'), (t) => t.replace('default: 20', 'default: 500'));
  edit(f, sch('v1CreateOrder', 'V1CreateOrderRequest'), (t) => t.replace(/^( *)maxLength: 500$/m, '$1maxLength: 500\n$1default: 42'));
  // IS-012 (W, manual) ×1: a copy-group member drifted from its origin
  edit(f, sch('v1ListOrders', 'V1ListOrdersCustomer'), (t) => t.replace(/^( *)description: Full name$/m, '$1description: Full name\n$1maxLength: 200'));
  // RF-002 (E, manual) ×1: reference to a file that does not exist (the intended target is shared/types/Uuid.yaml)
  edit(f, sch('onOrderCreated', 'OnOrderCreatedEvent'), (t) => t.replace('../../../shared/types/Uuid.yaml', '../../../shared/types/UUID.yaml'));
  return f;
}
