/* eslint-disable complexity, max-depth, typescript/no-unsafe-type-assertion -- verification harness, outside the product gates */
/**
 * Verification harness (merge orders): invariants of one queue run, beyond the exits checked while it ran.
 */
import { isExcluded } from '../../../../src/compose/index.ts';
import { isJsonObject, type Json, type JsonObject } from '../../../../src/util/index.ts';
import { parseYaml } from '../../../../src/yaml/index.ts';
import type { TicketId } from '../tickets.ts';
import type { OrderResult } from './queue.ts';

type Token = 'order' | 'createOrder' | 'root' | 'warehouse';

/** What each ticket's migration touches (the `Order` model and its cascade over the endpoints that reach it as `order`). */
const TOUCHES: Readonly<Record<TicketId, readonly Token[]>> = {
  T1: ['order', 'createOrder'],
  T2: ['root'],
  T3: ['order', 'createOrder'],
  T4: ['order', 'createOrder', 'warehouse'],
  T5: ['createOrder', 'root'],
};

export interface Expected {
  readonly rebases: ReadonlyMap<TicketId, number>;
  /** the ticket that needs the one manual resolution */
  readonly manual: TicketId;
  /** the description `Order.note` ends with */
  readonly note: string;
  /**
   * Whether POST /api/v2/orders (T5's copy of createOrder) accepts trackingNumber: T1's exclusion reaches the copy only
   * when T1 merges before T5 (T5's rebase copies the current source, R5); when T5 merges first, T1's replay applies
   * the exclusion to the v1 file only (R1/R4), the copy is not followed.
   */
  readonly v2AcceptsTracking: boolean;
  /** the class of final APIs this order should share bytes with */
  readonly apiClass: string;
}

const NOTE: Readonly<Record<'T3' | 'T4', string>> = {
  T3: 'Delivery instructions',
  T4: 'Free-text customer comment',
};

/** A model of the queue: rebases per ticket from file overlap, the K1 on the later of T3/T4 (T4 then keeps only Warehouse). */
export function expected(order: readonly TicketId[]): Expected {
  const touches = new Map<TicketId, Set<Token>>(order.map((id) => [id, new Set(TOUCHES[id])]));
  const rebases = new Map<TicketId, number>(order.map((id) => [id, 0]));
  const t3 = order.indexOf('T3');
  const t4 = order.indexOf('T4');
  const manual: TicketId = t3 > t4 ? 'T3' : 'T4';
  for (const [index, merged] of order.entries()) {
    const done = touches.get(merged) ?? new Set<Token>();
    for (const open of order.slice(index + 1)) {
      const mine = touches.get(open) ?? new Set<Token>();
      if (![...mine].some((token) => done.has(token))) continue;
      rebases.set(open, (rebases.get(open) ?? 0) + 1);
      if (open === 'T4' && merged === 'T3') touches.set('T4', new Set(['warehouse']));
    }
  }
  const v2AcceptsTracking = order.indexOf('T5') < order.indexOf('T1');
  const note = NOTE[manual === 'T3' ? 'T4' : 'T3'];
  return {
    rebases,
    manual,
    note,
    v2AcceptsTracking,
    apiClass: `note=${manual === 'T3' ? 'T4' : 'T3'} v2tracking=${v2AcceptsTracking}`,
  };
}

function at(value: Json | undefined, ...path: string[]): Json | undefined {
  let current = value;
  for (const key of path) {
    if (current === undefined || !isJsonObject(current)) return undefined;
    current = current[key];
  }
  return current;
}

function bundleChecks(bundle: string, want: Expected): string[] {
  const doc = parseYaml(bundle, { file: 'shop.yaml' }).value;
  const problems: string[] = [];
  const schemas = at(doc, 'components', 'schemas');
  const order = at(schemas, 'Order');
  const props = at(order, 'properties') as JsonObject | undefined;
  if (at(props, 'trackingNumber') === undefined) problems.push('API: Order.trackingNumber missing (T1)');
  if (at(doc, 'paths', '/api/v1/stock/{sku}/history', 'get') === undefined)
    problems.push('API: stock history missing (T2)');
  if (at(schemas, 'Customer', 'properties', 'loyaltyTier') === undefined)
    problems.push('API: Order.customer.loyaltyTier missing (T3)');
  const note = at(props, 'note', 'description');
  if (note !== want.note) problems.push(`API: Order.note.description ${JSON.stringify(note)} != ${want.note}`);
  const warehouse = at(schemas, 'Warehouse', 'properties');
  if (at(warehouse, 'postalCode') === undefined || at(warehouse, 'zip') !== undefined)
    problems.push('API: Warehouse.zip not renamed to postalCode (T4)');
  if (at(doc, 'paths', '/api/v2/orders', 'post') === undefined) problems.push('API: POST /api/v2/orders missing (T5)');
  if (at(doc, 'paths', '/api/v1/orders', 'post', 'deprecated') !== true)
    problems.push('API: POST /api/v1/orders not deprecated (T5)');
  const request = (route: string): Json | undefined =>
    at(doc, 'paths', route, 'post', 'requestBody', 'content', 'application/json', 'schema', 'properties');
  // The render form keeps an exclusion (`trackingNumber: false`) where the object is open, so an excluded property
  // may be listed: only a property that is listed and not an exclusion is accepted.
  const accepts = (route: string): boolean => {
    const property = at(request(route), 'trackingNumber');
    return property !== undefined && !isExcluded(property);
  };
  if (accepts('/api/v1/orders'))
    problems.push('API: POST /api/v1/orders request accepts trackingNumber (T1 excluded it)');
  const v2Accepts = accepts('/api/v2/orders');
  if (v2Accepts !== want.v2AcceptsTracking)
    problems.push(
      `API: POST /api/v2/orders request ${v2Accepts ? 'accepts' : 'excludes'} trackingNumber (model: ${want.v2AcceptsTracking ? 'accepts' : 'excludes'})`,
    );
  return problems;
}

/** Invariants of a finished run (problems found while it ran are already in `result.problems`). */
export function orderInvariants(result: OrderResult): string[] {
  const problems: string[] = [];
  const want = expected(result.order);
  if (result.merges.length !== 5 || result.merges.some((merge) => merge.mergeExit !== 0))
    problems.push(`landed ${result.merges.filter((merge) => merge.mergeExit === 0).length} of 5`);
  const resolves = result.cycles.reduce((sum, cycle) => sum + cycle.resolves, 0);
  const manualCycles = result.cycles.filter((cycle) => cycle.resolves > 0);
  if (resolves !== 1) problems.push(`${resolves} manual resolutions (expected 1)`);
  if (manualCycles.some((cycle) => cycle.ticket !== want.manual))
    problems.push(`resolution on ${manualCycles.map((cycle) => cycle.ticket).join()} (expected ${want.manual})`);
  const conflicts = result.cycles.flatMap((cycle) => cycle.conflicts);
  for (const conflict of conflicts)
    if (
      conflict.kind !== 'K1' ||
      conflict.file !== 'schemas/Order.yaml' ||
      !conflict.path.endsWith('/note/description')
    )
      problems.push(`unexpected conflict ${JSON.stringify(conflict)}`);
  for (const id of result.order) {
    const mine = result.cycles.filter((cycle) => cycle.ticket === id);
    const rebases = mine.filter((cycle) => cycle.rebaseExit !== undefined).length;
    const wanted = want.rebases.get(id) ?? 0;
    if (rebases !== wanted) problems.push(`${id}: ${rebases} rebases (model: ${wanted})`);
    if (rebases > result.order.indexOf(id)) problems.push(`${id}: more rebases than earlier merges`);
    for (const cycle of mine.filter((item) => item.rebaseExit !== undefined)) {
      const merge = result.merges[cycle.round - 1];
      const overlap = cycle.rv009Files.filter((file) => merge?.changedFiles.includes(file));
      if (merge !== undefined && overlap.length === 0)
        problems.push(`${id} round ${cycle.round}: RV-009 on ${cycle.rv009Files.join()} not changed by ${merge.tag}`);
    }
    const ids = new Set(mine.flatMap((cycle) => cycle.conflicts.map((conflict) => conflict.id)));
    if (ids.size > 1) problems.push(`${id}: conflict ids changed across rebases ${[...ids].join()}`);
  }
  if (result.bundle !== undefined) problems.push(...bundleChecks(result.bundle, want));
  else if (result.problems.length === 0) problems.push('no final bundle');
  return problems;
}
