/**
 * Security scheme definitions (AD §16.3) with the rules of api-smart-diff 2.0.2 (`openapi3.rules.ts`
 * `securitySchemeRules`): a scheme added or removed is non-breaking (requirements decide who must use it); its
 * `type`, `name`, `in`, `scheme` and flows change what a client sends; endpoint URLs moved are risky.
 */
import { childPointer, codePointCompare, isString } from '../util/index.ts';
import { materialize, type ModelNode } from './node.ts';
import { ANNOTATION, BREAKING, DEPRECATED, NON_BREAKING, RISKY, type Verdict } from './classifyRules.ts';
import type { ChangeClass, ClassifiedChange } from './classifyTypes.ts';

const B = BREAKING;
const N = NON_BREAKING;
const A = ANNOTATION;
const R = RISKY;

interface Pair {
  readonly before?: ModelNode;
  readonly after?: ModelNode;
}

type Slots = readonly [ChangeClass, ChangeClass, ChangeClass | ((pair: Required<Pair>) => ChangeClass)];

const RULE = 'security-scheme';

/** A scheme definition added or removed: non-breaking (requirements decide who must use it). */
export function schemeVerdict(): Verdict & { keyword: string } {
  return { class: N, rule: RULE, keyword: 'securitySchemes' };
}

function lowerText(node: ModelNode): string | undefined {
  return node.t === 'leaf' && isString(node.value) ? node.value.toLowerCase() : undefined;
}

/** HTTP authentication scheme names compare case-insensitively. */
function caseInsensitive({ before, after }: Required<Pair>): ChangeClass {
  const name = lowerText(before);
  return name !== undefined && name === lowerText(after) ? A : B;
}

const ENDPOINT_URL: Slots = [B, N, R];
const OPTIONAL_URL: Slots = [N, B, R];

/** A leaf field's slots, or a group: an object with field rules or a map whose entries share one rule. */
type Rule = Slots | Group;

interface Group {
  readonly slots: readonly [ChangeClass, ChangeClass];
  readonly each?: Rule;
  readonly fields?: Readonly<Record<string, Rule>>;
}

const FLOW: Readonly<Record<string, Rule>> = {
  authorizationUrl: ENDPOINT_URL,
  tokenUrl: ENDPOINT_URL,
  deviceAuthorizationUrl: ENDPOINT_URL,
  refreshUrl: OPTIONAL_URL,
  scopes: { slots: [N, B], each: [N, B, A] },
};

const SCHEME: Readonly<Record<string, Rule>> = {
  type: [B, N, B],
  name: [B, N, B],
  in: [B, N, B],
  scheme: [B, N, caseInsensitive],
  openIdConnectUrl: ENDPOINT_URL,
  oauth2MetadataUrl: OPTIONAL_URL,
  flows: { slots: [B, N], each: { slots: [N, B], fields: FLOW } },
};

function entriesOf(node: ModelNode | undefined): ReadonlyMap<string, ModelNode> {
  return new Map(node !== undefined && (node.t === 'map' || node.t === 'omap') ? node.entries : []);
}

interface At {
  readonly pointer: string;
  readonly key: string;
  readonly pair: Pair;
}

function change(at: At, value: ChangeClass): ClassifiedChange {
  const { before, after } = at.pair;
  return {
    class: value,
    rule: RULE,
    keyword: at.key,
    action: before === undefined ? 'add' : after === undefined ? 'remove' : 'replace',
    pointer: at.pointer,
    context: {},
    ...(before === undefined ? {} : { before: materialize(before, 8) }),
    ...(after === undefined ? {} : { after: materialize(after, 8) }),
  };
}

function isSlots(rule: Rule): rule is Slots {
  return Array.isArray(rule);
}

function leafChange(at: At, slots: Slots): ClassifiedChange {
  const { before, after } = at.pair;
  if (before === undefined) return change(at, slots[0]);
  if (after === undefined) return change(at, slots[1]);
  const replace = slots[2];
  return change(at, typeof replace === 'function' ? replace({ before, after }) : replace);
}

function pairOf(before: ModelNode | undefined, after: ModelNode | undefined): Pair {
  return { ...(before === undefined ? {} : { before }), ...(after === undefined ? {} : { after }) };
}

type RuleOf = (key: string) => Rule | undefined;

/** The differing keys of two maps, each by its rule (no rule: an annotation, or `deprecated`). */
function differing(pointer: string, pair: Required<Pair>, ruleOf: RuleOf): ClassifiedChange[] {
  const left = entriesOf(pair.before);
  const right = entriesOf(pair.after);
  return [...new Set([...left.keys(), ...right.keys()])]
    .sort(codePointCompare)
    .filter((key) => left.get(key)?.hash !== right.get(key)?.hash)
    .flatMap((key) => {
      const at = { pointer: childPointer(pointer, key), key, pair: pairOf(left.get(key), right.get(key)) };
      const rule = ruleOf(key);
      if (rule === undefined) return [change(at, key === 'deprecated' ? DEPRECATED : A)];
      return ruleChanges(at, rule);
    });
}

function fieldRule(fields: Readonly<Record<string, Rule>> | undefined): RuleOf {
  return (key) => (fields !== undefined && Object.hasOwn(fields, key) ? fields[key] : undefined);
}

function ruleChanges(at: At, rule: Rule): ClassifiedChange[] {
  if (isSlots(rule)) return [leafChange(at, rule)];
  const { before, after } = at.pair;
  if (before === undefined || after === undefined)
    return [change(at, before === undefined ? rule.slots[0] : rule.slots[1])];
  const { each } = rule;
  return differing(at.pointer, { before, after }, each === undefined ? fieldRule(rule.fields) : () => each);
}

/**
 * The field changes of a security scheme defined on both sides; none when one side does not define it (a requirement
 * naming an undefined scheme: the definition added or removed is a document-level change).
 */
export function schemeChangesOf(name: string, pair: Pair): ClassifiedChange[] {
  const { before, after } = pair;
  if (before === undefined || after === undefined) return [];
  const pointer = `/components/securitySchemes/${name}`;
  if (entriesOf(before).size === 0 || entriesOf(after).size === 0)
    return [change({ pointer, key: 'securitySchemes', pair }, B)];
  return differing(pointer, { before, after }, fieldRule(SCHEME));
}
