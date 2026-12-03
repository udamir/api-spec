/**
 * References inside the content of a tree file (AD §5.5): every `$ref` and every discriminator mapping value that names
 * a file, found with the OpenAPI contexts (example values and extensions are opaque, the root index of `openapi.yaml`
 * is derived). Apply rewrites them when files move (relative paths) and when versions move (the version fragment);
 * capture strips their version fragments, which are derived.
 */
import { stripRootIndex } from '../layout/index.ts';
import { walkContexts, type Context } from '../oas/index.ts';
import { relativeReference, resolveReference, splitReference, splitVersionPointer } from '../revision/index.ts';
import { childPointer, getProp, isJsonObject, isString, type Json, type JsonObject } from '../util/index.ts';
import { setAtPointer, type StateFile } from './state.ts';

export interface RefSite {
  /** Content pointer of the reference string (`…/$ref` or `…/mapping/<name>`) */
  readonly pointer: string;
  /** Content pointer of the node holding it */
  readonly holder: string;
  readonly ref: string;
}

/** A discriminator mapping value that names a file (not a bare component name). */
function isFileMapping(value: string): boolean {
  return value.includes('/') || value.includes('#') || value.endsWith('.yaml');
}

function mappingSites(value: JsonObject, pointer: string): RefSite[] {
  const mapping = getProp(value, 'mapping');
  if (mapping === undefined || !isJsonObject(mapping)) return [];
  return Object.entries(mapping).flatMap(([name, target]) =>
    isString(target) && isFileMapping(target)
      ? [{ pointer: childPointer(childPointer(pointer, 'mapping'), name), holder: pointer, ref: target }]
      : [],
  );
}

/** Every reference in a file's content, in document order. */
export function refSites(file: Pick<StateFile, 'kind' | 'content'>, context: Context): RefSite[] {
  if (file.content === null) return [];
  const walked = file.kind === 'openapi' ? stripRootIndex(file.content) : file.content;
  const sites: RefSite[] = [];
  for (const node of walkContexts(walked, context)) {
    if (!isJsonObject(node.value) || node.context.kind !== 'object') continue;
    const ref = getProp(node.value, '$ref');
    if (isString(ref)) sites.push({ pointer: childPointer(node.pointer, '$ref'), holder: node.pointer, ref });
    if (node.context.type === 'Discriminator') sites.push(...mappingSites(node.value, node.pointer));
  }
  return sites;
}

/** The content with every reference passed through `rewrite` (unchanged content when nothing changes). */
export function mapRefs(
  file: Pick<StateFile, 'kind' | 'content'>,
  context: Context,
  rewrite: (site: RefSite) => string,
): Json {
  return mapSites(file.content, refSites(file, context), rewrite);
}

/** `mapRefs` over sites already found (in document order) in `content`. */
export function mapSites(content: Json, sites: readonly RefSite[], rewrite: (site: RefSite) => string): Json {
  let result = content;
  for (const site of sites) {
    const next = rewrite(site);
    if (next !== site.ref) result = setAtPointer(result, site.pointer, next);
  }
  return result;
}

/** The file a reference written in `from` names, or `undefined` when it does not resolve to a file. */
export function refTarget(from: string, ref: string): string | undefined {
  const resolved = resolveReference(from, ref);
  return resolved.ok ? resolved.file : undefined;
}

function withFragment(path: string, fragment: string | undefined): string {
  return fragment === undefined ? path : `${path}#${fragment}`;
}

/** A reference written in `from` naming `target` (repository path), keeping the fragment as written. */
export function pointRef(from: string, target: string, ref: string): string {
  return withFragment(relativeReference(from, target), splitReference(ref).fragment);
}

/** The reference with its version segment set to `version` (inserted when absent), other text kept as written. */
export function withVersion(ref: string, version: string): string {
  const { path, fragment } = splitReference(ref);
  if (fragment === undefined || fragment === '') return `${path}#/${version}`;
  const decoded = safeDecode(fragment);
  const current = decoded === undefined ? undefined : splitVersionPointer(decoded).version;
  if (current === undefined) return `${path}#/${version}${fragment}`;
  return `${path}#/${version}${restOf(fragment)}`;
}

/** The raw fragment after its first segment (`/v1.0/A%3AB` → `/A%3AB`). */
function restOf(fragment: string): string {
  const slash = fragment.indexOf('/', 1);
  return slash < 0 ? '' : fragment.slice(slash);
}

/** The reference without its version segment (`x.yaml#/v1.2/A` → `x.yaml#/A`, `x.yaml#/v1.2` → `x.yaml`). */
export function withoutVersion(ref: string): string {
  const { path, fragment } = splitReference(ref);
  const decoded = fragment === undefined ? undefined : safeDecode(fragment);
  if (fragment === undefined || decoded === undefined || splitVersionPointer(decoded).version === undefined) return ref;
  const rest = restOf(fragment);
  return rest === '' ? path : `${path}#${rest}`;
}

function safeDecode(text: string): string | undefined {
  try {
    return decodeURIComponent(text);
  } catch {
    return undefined;
  }
}
