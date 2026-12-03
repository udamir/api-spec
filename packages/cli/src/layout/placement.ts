/**
 * Endpoint identity and placement (AD §4.3 rule 2, §5.4): an endpoint is identified by `x-aspec-endpoint: <METHOD>
 * <path>` (a webhook by `x-aspec-webhook: <METHOD> <name>`), never by its folder. Its folder is `apiFolder` plus the
 * route after `stripApiPathPrefix`, without template segments (`{version}` in the prefix matches one segment); a route
 * without the prefix keeps its full path; a path with no literal segment goes to `_root`. The file name is the
 * `operationId`.
 */
import { HTTP_METHODS } from '../oas/index.ts';
import { encodeName } from '../store/index.ts';
import { getProp, isJsonObject, isString, type Json } from '../util/index.ts';
import type { Layout } from './folders.ts';
import { fileNameOf } from './names.ts';

export const ENDPOINT_KEY = 'x-aspec-endpoint';
export const WEBHOOK_KEY = 'x-aspec-webhook';
/** Folder of endpoints whose route has no literal segment. */
export const ROOT_SEGMENT = '_root';
/** Folder of webhook endpoints inside the endpoint folder (an aspec convention; AD §5.8 names no folder). */
export const WEBHOOKS_SEGMENT = '_webhooks';

export type Route =
  | { readonly kind: 'path'; readonly method: string; readonly path: string }
  | { readonly kind: 'webhook'; readonly method: string; readonly name: string };

const METHODS: ReadonlySet<string> = new Set(HTTP_METHODS.map((method) => method.toUpperCase()));
const TEMPLATE = /^\{[^}]*\}$/;

function splitMarker(text: string): readonly [string, string] | undefined {
  const at = text.indexOf(' ');
  const method = text.slice(0, at);
  const rest = text.slice(at + 1);
  return at > 0 && METHODS.has(method) && rest !== '' && rest.trim() === rest ? [method, rest] : undefined;
}

/** A path route marker (`GET /orders/{id}`), or `undefined` when the text is not `<METHOD> /<path>`. */
export function parsePathRoute(text: string): Route | undefined {
  const parts = splitMarker(text);
  if (parts === undefined || !parts[1].startsWith('/')) return undefined;
  return { kind: 'path', method: parts[0], path: parts[1] };
}

/** A webhook marker (`POST orderShipped`), or `undefined`. */
export function parseWebhookRoute(text: string): Route | undefined {
  const parts = splitMarker(text);
  return parts === undefined ? undefined : { kind: 'webhook', method: parts[0], name: parts[1] };
}

/**
 * The route of an endpoint file value: `undefined` when it has no marker; `'malformed'` when a marker is not
 * `<METHOD> <path>`, or when both markers are present.
 */
export function endpointRoute(value: Json): Route | 'malformed' | undefined {
  if (!isJsonObject(value)) return undefined;
  const path = getProp(value, ENDPOINT_KEY);
  const webhook = getProp(value, WEBHOOK_KEY);
  if (path === undefined && webhook === undefined) return undefined;
  if (path !== undefined && webhook !== undefined) return 'malformed';
  return markerRoute(path, webhook) ?? 'malformed';
}

function markerRoute(path: Json | undefined, webhook: Json | undefined): Route | undefined {
  if (isString(path)) return parsePathRoute(path);
  return isString(webhook) ? parseWebhookRoute(webhook) : undefined;
}

/** The marker text of a route (`GET /orders`). */
export function formatRoute(route: Route): string {
  return `${route.method} ${route.kind === 'path' ? route.path : route.name}`;
}

/** Route identity with template names erased (TR-010): `GET /a/{}`, `webhook POST name`. */
export function routeKey(route: Route): string {
  return route.kind === 'path'
    ? `${route.method} ${route.path.replaceAll(/\{[^}]*\}/g, '{}')}`
    : `webhook ${route.method} ${route.name}`;
}

/** The route path after `stripApiPathPrefix` (`{…}` in the prefix matches one segment), or the full path. */
export function strippedSegments(path: string, prefix: string): readonly string[] {
  const segments = path.split('/').filter((segment) => segment !== '');
  const wanted = prefix.split('/').filter((segment) => segment !== '');
  const matches = wanted.length > 0 && wanted.every((segment, index) => segmentMatches(segment, segments[index]));
  return matches ? segments.slice(wanted.length) : segments;
}

function segmentMatches(pattern: string, segment: string | undefined): boolean {
  return segment !== undefined && (TEMPLATE.test(pattern) || pattern === segment);
}

/** The repository folder of an endpoint (AD §4.3 rule 2). */
export function endpointFolder(route: Route, layout: Layout): string {
  if (route.kind === 'webhook') return [layout.apiFolder, WEBHOOKS_SEGMENT].join('/');
  const literal = strippedSegments(route.path, layout.stripApiPathPrefix).filter((segment) => !TEMPLATE.test(segment));
  const folders = literal.length === 0 ? [ROOT_SEGMENT] : literal.map(encodeName);
  return [layout.apiFolder, ...folders].join('/');
}

/** The repository path of an endpoint file: its folder plus `<operationId>.yaml`. */
export function endpointPath(route: Route, operationId: string, layout: Layout): string {
  return `${endpointFolder(route, layout)}/${fileNameOf(operationId)}`;
}
