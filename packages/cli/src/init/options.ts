/**
 * Options of `aspec init` and their parsing: `--operation-id <route>=<id>` and `--name-map <component>=<name>`
 * pairs, the API name (kebab case of `info.title` when `--name` is not given), and option values (IN-006 when invalid).
 */
import { parsePathRoute, parseWebhookRoute, routeKey, type SharingMode } from '../layout/index.ts';
import { AspecError } from '../util/index.ts';
import type { ExtractMode } from './emit/endpoint.ts';
import type { FetchText } from './input/documents.ts';

export interface InitOptions {
  /** Directory the command runs in (relative paths are resolved against it) */
  readonly cwd: string;
  /** Absolute repository root (`--out`, default the working directory) */
  readonly out: string;
  /** The contract to import, as given */
  readonly input?: string;
  readonly name?: string;
  readonly mode: SharingMode;
  readonly localTypes: boolean;
  readonly entityCatalog?: string;
  readonly inferDecisions?: string;
  readonly infer?: boolean;
  readonly apiFolder?: string;
  readonly stripApiPathPrefix?: string;
  readonly refSiblings: 'drop' | 'keep';
  readonly convert: boolean;
  readonly dialectCheck: 'strict' | 'warn';
  readonly extractInline: ExtractMode;
  readonly dropUnused: boolean;
  /** Route key (`GET /orders/{}`) → operationId */
  readonly operationIds: ReadonlyMap<string, string>;
  /** Component name → new name */
  readonly nameMap: ReadonlyMap<string, string>;
  readonly allowRemote: boolean;
  readonly fetchText?: FetchText;
  readonly codeowners?: string;
  readonly collapseGenerated: boolean;
  readonly gitSetup: boolean;
  readonly dryRun: boolean;
}

function invalid(actual: string): never {
  throw new AspecError('config', { rule: 'IN-006', template: 'invalid-option', actual });
}

function splitPair(text: string, option: string): readonly [string, string] {
  const at = text.lastIndexOf('=');
  if (at <= 0 || at === text.length - 1) invalid(`${option} ${text}`);
  return [text.slice(0, at), text.slice(at + 1)];
}

/** `--operation-id` values by route key; a route is `<METHOD> /<path>` or `<METHOD> <webhook>`. */
export function parseOperationIds(values: readonly string[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const value of values) {
    const [routeText, id] = splitPair(value, '--operation-id');
    const route = parsePathRoute(routeText.trim()) ?? parseWebhookRoute(routeText.trim());
    if (route === undefined) invalid(`--operation-id ${value}`);
    out.set(routeKey(route), id);
  }
  return out;
}

/** `--name-map` values by input component name. */
export function parseNameMap(values: readonly string[]): Map<string, string> {
  return new Map(values.map((value) => splitPair(value, '--name-map')));
}

/** One of the allowed values of an option, or IN-006. */
export function choice<T extends string>(value: string, allowed: readonly T[], option: string): T {
  const found = allowed.find((item) => item === value);
  if (found === undefined) invalid(`${option} ${value}`);
  return found;
}

/** The API name: kebab case (`Orders API` → `orders-api`), `api` when nothing is left. */
export function kebabName(text: string): string {
  const kebab = text
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, '-')
    .replaceAll(/^-+|-+$/g, '');
  return kebab === '' ? 'api' : kebab;
}
