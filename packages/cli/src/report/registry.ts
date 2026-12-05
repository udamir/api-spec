/**
 * Rule definitions and the rule registry. Every module that reports findings defines its rules with `defineRule` and
 * exports them as a list; the CLI composes the lists into one registry (`createRuleRegistry`), which `aspec rules`,
 * the report builder (exit conditions) and the SARIF renderer read.
 */
import { codePointCompare, type ExitCondition } from '../util/index.ts';
import type { Fixability, Level } from './types.ts';

export interface RuleDef {
  /**
   * `XX-000`: two capital letters (the family), a dash, three digits; or an external rule id `<namespace>/<id>` of a
   * tool aspec runs (`lint/operation-summary`: a result code of `aspec lint`), whose family is the namespace
   */
  readonly id: string;
  readonly family: string;
  readonly level: Level;
  /** Short name, such as `duplicate-key` */
  readonly title: string;
  /** One paragraph: what the rule detects */
  readonly description: string;
  readonly fixability: Fixability;
  /** Default remediation action text */
  readonly action: string;
  readonly version: number;
  /** Message templates by id; `{name}` placeholders take numbers or CLI-authored words only */
  readonly templates: Readonly<Record<string, string>>;
  /** Exit condition a finding of this rule raises instead of the level's default (AD §16.7) */
  readonly condition?: ExitCondition;
}

export interface RuleSpec extends Omit<RuleDef, 'family' | 'version'> {
  readonly version?: number;
}

const RULE_ID = /^([A-Z]{2})-\d{3}$/;

/** Validates and completes a rule definition; throws on a malformed id or an empty template table (programming errors). */
export function defineRule(spec: RuleSpec): RuleDef {
  const match = RULE_ID.exec(spec.id);
  if (match?.[1] === undefined) throw new Error(`invalid rule id: ${spec.id}`);
  return defineRuleOf(spec, match[1]);
}

/** An external rule: a rule of a tool aspec runs, reported under the tool's namespace (`lint/<result code>`). */
export interface ExternalRuleSpec {
  /** Lower-case namespace, such as `lint` */
  readonly namespace: string;
  /** The tool's own rule id (`operation-summary`); any text without line breaks */
  readonly code: string;
  readonly level: Level;
  readonly title: string;
  readonly description: string;
  readonly action: string;
  /** Message templates by id, as for aspec's own rules */
  readonly templates: Readonly<Record<string, string>>;
}

const NAMESPACE = /^[a-z][a-z0-9-]*$/;

/** True for an external rule id (`lint/operation-summary`). */
export function isExternalRuleId(id: string): boolean {
  const slash = id.indexOf('/');
  return slash > 0 && NAMESPACE.test(id.slice(0, slash)) && /^[^\r\n]+$/.test(id.slice(slash + 1));
}

/** An external rule's definition (`<namespace>/<code>`, family `<namespace>`); throws on a malformed id. */
export function defineExternalRule(spec: ExternalRuleSpec): RuleDef {
  const id = `${spec.namespace}/${spec.code}`;
  if (!isExternalRuleId(id)) throw new Error(`invalid external rule id: ${id}`);
  const { level, title, description, action, templates } = spec;
  return defineRuleOf({ id, level, title, description, action, templates, fixability: 'manual' }, spec.namespace);
}

function defineRuleOf(spec: RuleSpec, family: string): RuleDef {
  if (Object.keys(spec.templates).length === 0) throw new Error(`rule ${spec.id} has no message templates`);
  return { ...spec, family, version: spec.version ?? 1 };
}

export interface RuleRegistry {
  readonly size: number;
  get(id: string): RuleDef | undefined;
  /** The rule with this id; throws when it is not registered (a programming error). */
  require(id: string): RuleDef;
  /** Every rule in code-point order of id. */
  all(): readonly RuleDef[];
  /** Rules matching a selector: an id (`RV-001`), a family wildcard (`NM-*`) or a family (`NM`). */
  select(selector: string): readonly RuleDef[];
  /** A new registry with these rules added. */
  with(rules: Iterable<RuleDef>): RuleRegistry;
}

/** Builds a registry; throws when two definitions share an id. */
export function createRuleRegistry(rules: Iterable<RuleDef>): RuleRegistry {
  const byId = new Map<string, RuleDef>();
  for (const rule of rules) {
    if (byId.has(rule.id)) throw new Error(`duplicate rule id: ${rule.id}`);
    byId.set(rule.id, rule);
  }
  const sorted = [...byId.values()].sort((a, b) => codePointCompare(a.id, b.id));
  return {
    size: sorted.length,
    get: (id) => byId.get(id),
    require: (id) => requireRule(byId, id),
    all: () => sorted,
    select: (selector) => sorted.filter((rule) => matchesSelector(rule, selector)),
    with: (more) => createRuleRegistry([...sorted, ...more]),
  };
}

function requireRule(byId: ReadonlyMap<string, RuleDef>, id: string): RuleDef {
  const rule = byId.get(id);
  if (rule === undefined) throw new Error(`rule not registered: ${id}`);
  return rule;
}

function matchesSelector(rule: RuleDef, selector: string): boolean {
  return rule.id === selector || rule.family === selector || `${rule.family}-*` === selector;
}
