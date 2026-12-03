/** Creating findings from rule definitions: fixed templates, typed values, stable fingerprints. */
import { optional, sha256, type AspecError, type Json, type TemplateVars } from '../util/index.ts';
import { CORE_RULES } from './messages.ts';
import { createRuleRegistry, type RuleDef, type RuleRegistry } from './registry.ts';
import type {
  ApiContext,
  ChangeRef,
  Finding,
  Level,
  Location,
  RelatedLocation,
  RemediationChoice,
  RemediationPatch,
  SourceRange,
} from './types.ts';

export interface FindingInput {
  readonly template: string;
  readonly vars?: TemplateVars;
  /** x-untrusted */
  readonly file?: string;
  /** x-untrusted */
  readonly pointer?: string;
  readonly range?: SourceRange;
  readonly change?: ChangeRef;
  readonly related?: readonly RelatedLocation[];
  readonly context?: ApiContext;
  readonly actual?: Json;
  readonly expected?: Json;
  /** Overrides the rule's level where the manifest allows it */
  readonly level?: Level;
  readonly action?: string;
  readonly command?: string;
  readonly patch?: RemediationPatch;
  readonly choices?: readonly RemediationChoice[];
  readonly blocks?: readonly string[];
  readonly blockedBy?: readonly string[];
}

/** Registry of the core rules (parse, configuration, runtime). */
export const CORE_REGISTRY: RuleRegistry = createRuleRegistry(CORE_RULES);

/** Replaces `{name}` placeholders; an unknown placeholder is left as written. */
export function formatTemplate(template: string, vars: TemplateVars = {}): string {
  return template.replaceAll(/\{(\w+)\}/g, (whole, name: string) =>
    Object.hasOwn(vars, name) ? String(vars[name]) : whole,
  );
}

/**
 * Fingerprint that survives unrelated line moves: rule, file, pointer, endpoint and template, never the line. `template`
 * is the template id, followed by the code (`<template>\0<code>`) for a template that stands for several underlying
 * rules (`{code}`: the engine rule, the merge problem), so two problems one aspec rule maps at one node stay two.
 */
export function fingerprint(
  rule: string,
  location: Location,
  context: ApiContext | undefined,
  template: string,
): string {
  const parts = [rule, location.file ?? '', location.pointer ?? '', context?.endpoint ?? '', template];
  return sha256(parts.join('\0')).slice(0, 16);
}

/** The template part of a fingerprint: the template id and, when the template has one, its `{code}`. */
function templateKey(input: FindingInput): string {
  const code = input.vars?.['code'];
  return code === undefined ? input.template : `${input.template}\0${String(code)}`;
}

/** A finding of `rule`; throws when the template id is not one of the rule's templates (a programming error). */
export function createFinding(rule: RuleDef, input: FindingInput): Finding {
  const template = rule.templates[input.template];
  if (template === undefined) throw new Error(`rule ${rule.id} has no template ${input.template}`);
  const location = locationOf(input);
  return {
    id: fingerprint(rule.id, location, input.context, templateKey(input)),
    rule: rule.id,
    ruleVersion: rule.version,
    level: input.level ?? rule.level,
    category: rule.family,
    message: { template: input.template, text: formatTemplate(template, input.vars) },
    location,
    ...optional('related', input.related),
    ...optional('context', input.context),
    ...optional('actual', input.actual),
    ...optional('expected', input.expected),
    remediation: {
      fixability: rule.fixability,
      action: input.action ?? rule.action,
      ...optional('command', input.command),
      ...optional('patch', input.patch),
      ...optional('choices', input.choices),
    },
    ...optional('blocks', input.blocks),
    ...optional('blockedBy', input.blockedBy),
  };
}

function locationOf(input: FindingInput): Location {
  return {
    ...optional('file', input.file),
    ...optional('pointer', input.pointer),
    ...optional('range', input.range),
    ...optional('change', input.change),
  };
}

/** The finding an `AspecError` stands for; an unknown rule id becomes an internal failure finding. */
export function findingFromError(rules: RuleRegistry, error: AspecError): Finding {
  const rule = rules.get(error.seed.rule);
  if (rule === undefined || rule.templates[error.seed.template] === undefined) return internalFinding();
  const { seed } = error;
  return createFinding(rule, {
    template: seed.template,
    ...optional('vars', seed.vars),
    ...optional('file', seed.file),
    ...optional('pointer', seed.pointer),
    ...optional('actual', seed.actual),
    ...optional('expected', seed.expected),
    ...optional('command', seed.command),
  });
}

/** RT-001 for an unexpected exception. The exception text is never copied: it may hold API content. */
export function internalFinding(): Finding {
  return createFinding(CORE_REGISTRY.require('RT-001'), { template: 'exception' });
}
