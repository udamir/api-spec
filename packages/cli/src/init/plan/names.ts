/**
 * Component schema names (AD §8.6 renames, `--name-map`): a name given with `--name-map <component>=<name>` replaces
 * the input name, and a name that is not a valid OpenAPI component key (`Interval type`), or that collides with an
 * earlier name after ASCII case folding (`node` after `Node`), is made one (PascalCase words,
 * a numeric suffix against collisions after ASCII case folding). Every rename is a typed planned change and rewrites the
 * references to the component. Runs after discriminators are explicit, so wire values keep the input names.
 */
import type { PlannedChange } from '../../compare/index.ts';
import { isSchemaContext } from '../../oas/index.ts';
import { pascalCase } from '../../layout/index.ts';
import type { Finding } from '../../report/index.ts';
import { asciiFold } from '../../store/index.ts';
import { formatPointer, getObject, objectFromEntries, parsePointer, type JsonObject } from '../../util/index.ts';
import { initFinding } from '../findings.ts';
import { internalPointer } from './refs.ts';
import { ROOT, rewriteNodeRefs, transformObject } from './walk.ts';

export interface Renamed {
  readonly doc: JsonObject;
  readonly changes: readonly PlannedChange[];
  readonly findings: readonly Finding[];
}

const VALID = /^[A-Za-z0-9._-]+$/;

function validName(name: string, taken: Set<string>): string {
  const base = pascalCase(name) || 'Schema';
  let candidate = base;
  for (let suffix = 2; taken.has(asciiFold(candidate)); suffix++) candidate = `${base}${suffix}`;
  return candidate;
}

/**
 * The valid names that stay: the first of each spelling after ASCII case folding (`Node` and `node` would be one file
 * on a case-insensitive file system, TR-004), unless a `--name-map` target already has it.
 */
function keptNames(names: readonly string[], nameMap: ReadonlyMap<string, string>, taken: Set<string>): Set<string> {
  const kept = new Set<string>();
  for (const name of names) {
    if (nameMap.has(name) || !VALID.test(name) || taken.has(asciiFold(name))) continue;
    taken.add(asciiFold(name));
    kept.add(name);
  }
  return kept;
}

/** Old name → new name for every schema that is renamed. */
export function renamePlan(
  names: readonly string[],
  nameMap: ReadonlyMap<string, string>,
): ReadonlyMap<string, string> {
  const taken = new Set([...nameMap.values()].map(asciiFold));
  const kept = keptNames(names, nameMap, taken);
  const plan = new Map<string, string>();
  for (const name of names) {
    const mapped = nameMap.get(name);
    if (mapped !== undefined) plan.set(name, mapped);
    else if (!kept.has(name)) {
      const valid = validName(name, taken);
      taken.add(asciiFold(valid));
      plan.set(name, valid);
    }
  }
  return plan;
}

function renameRef(ref: string, plan: ReadonlyMap<string, string>): string {
  const pointer = internalPointer(ref);
  const segments = pointer === undefined ? undefined : parsePointer(pointer);
  const name = segments?.[0] === 'components' && segments[1] === 'schemas' ? segments[2] : undefined;
  const renamed = name === undefined ? undefined : plan.get(name);
  if (segments === undefined || renamed === undefined) return ref;
  return `#${formatPointer(['components', 'schemas', renamed, ...segments.slice(3)])}`;
}

/** The Components Object with its schemas renamed (a plan is only made for a document that has schemas). */
function renameKeys(components: JsonObject, plan: ReadonlyMap<string, string>): JsonObject {
  const schemas = getObject(components, 'schemas');
  /* v8 ignore next -- renameSchemas returns before the transform when there are no component schemas */
  if (schemas === undefined) return components;
  return {
    ...components,
    schemas: objectFromEntries(Object.entries(schemas).map(([name, value]) => [plan.get(name) ?? name, value])),
  };
}

/** Applies `--name-map` and makes invalid component names valid. */
export function renameSchemas(doc: JsonObject, nameMap: ReadonlyMap<string, string>): Renamed {
  const schemas = getObject(getObject(doc, 'components') ?? {}, 'schemas') ?? {};
  const names = Object.keys(schemas);
  const unknown = [...nameMap.keys()].filter((name) => !names.includes(name));
  const findings = unknown.map((name) =>
    initFinding('IN-006', { template: 'invalid-option', actual: `--name-map ${name}` }),
  );
  const plan = renamePlan(names, nameMap);
  if (plan.size === 0) return { doc, changes: [], findings };
  const rewritten = transformObject(doc, ROOT, (node, context) => {
    if (isSchemaContext(context)) return rewriteNodeRefs(node, (ref) => renameRef(ref, plan));
    return context.kind === 'object' && context.type === 'Components' ? renameKeys(node, plan) : node;
  });
  const changes = [...plan].map(([from, to]): PlannedChange => ({ type: 'rename', kind: 'schema', from, to }));
  return { doc: rewritten, changes, findings };
}
