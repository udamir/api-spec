/** E-26 fixtures: tree variants built on the sample tree (canonical bytes). */
import { serializeValue } from '../../src/yaml/serialize.ts';
import { splitHeader, type LinkKind } from '../../src/yaml/header.ts';
import { parseYaml, toValue } from '../../src/yaml/parse.ts';
import { sampleTreeFiles } from '../../test/harness/sampleTree.ts';
import { rootContextForKind } from '../../src/oas/context.ts';
import { fileKindFromPath } from '../../src/merge/kind.ts';

export type Files = Record<string, string>;

export const ORIGIN = 'api/operations/v1CreateOrder/schemas/V1CreateOrderCustomer.yaml';
export const customer = () => ({ type: 'object', required: ['name'], properties: { name: { type: 'string', description: 'Full name' }, email: { $ref: '../../../shared/types/Email.yaml' } } });

const ctxOf = (p: string) => (p.endsWith('apispectree.yaml') ? 'Opaque' : rootContextForKind(fileKindFromPath(p)));

/** Parse a file of the map into value and header. */
export function read(files: Files, p: string): { value: any; comments: string[]; links: { kind: LinkKind; target: string }[] } {
  const text = files[p];
  if (text === undefined) throw new Error(`no file ${p}`);
  const { header } = splitHeader(text);
  return { value: toValue(parseYaml(text)), comments: header.comments, links: header.links.map((l) => ({ kind: l.kind, target: l.target })) };
}

/** Edit a file's value (and optionally its links) and re-serialize canonically. */
export function edit(files: Files, p: string, fn: (v: any) => any | void, links?: (l: { kind: LinkKind; target: string }[]) => { kind: LinkKind; target: string }[]): void {
  const r = read(files, p);
  const out = fn(r.value);
  const v = out === undefined ? r.value : out;
  files[p] = serializeValue(v, ctxOf(p), { comments: r.comments, links: links ? links(r.links) : r.links });
}

export function put(files: Files, p: string, value: unknown, links: { kind: LinkKind; target: string }[] = []): void {
  files[p] = serializeValue(value, ctxOf(p), { links });
}

/** Extra operation `v1Op<k>` (GET /api/v1/op<k>) whose response is a copy of the customer model; optional template part. */
export function addCopyOperation(files: Files, k: number, opts: { template?: boolean } = {}): string {
  const op = `v1Op${k}`;
  const Op = `V1Op${k}`;
  const copy = `api/operations/${op}/schemas/${Op}Customer.yaml`;
  const responses: Record<string, unknown> = { '200': { description: 'The customer', content: { 'application/json': { schema: { $ref: `./schemas/${Op}Customer.yaml` } } } } };
  if (opts.template) responses.default = { 'x-apispectree-template': 'default/responses/default', description: 'Error', content: { 'application/json': { schema: { $ref: '../../shared/errors/Error.yaml' } } } };
  put(files, `api/operations/${op}/operation.yaml`, { 'x-apispectree-route': `GET /api/v1/op${k}`, summary: `Operation ${k}`, responses });
  put(files, copy, customer(), [{ kind: 'copy-of', target: '../../v1CreateOrder/schemas/V1CreateOrderCustomer.yaml' }]);
  edit(files, ORIGIN, () => undefined, (l) => [...l, { kind: 'copy', target: `../../${op}/schemas/${Op}Customer.yaml` }]);
  return copy;
}

/** Sample tree whose customer copy group has `members` members (origin + copies). */
export function copyTree(members: number, opts: { template?: boolean } = {}): { files: Files; members: string[] } {
  const files: Files = sampleTreeFiles();
  const ms = [ORIGIN, 'api/operations/v1GetOrder/schemas/V1GetOrderCustomer.yaml', 'api/operations/v1ListOrders/schemas/V1ListOrdersCustomer.yaml'];
  for (let k = 1; ms.length < members; k++) ms.push(addCopyOperation(files, k, opts));
  return { files, members: ms };
}

export const addPhone = (maxLength?: number) => (v: any) => { v.properties.phone = { type: 'string', ...(maxLength ? { maxLength } : {}) }; };
