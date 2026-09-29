/**
 * Redocly adapter (DD §6.10.3): `lintFromString` with a config built from the rule map and a resolver that refuses
 * every external reference.
 */
import { createRequire } from 'node:module';
import { BaseResolver, createConfig, lintFromString } from '@redocly/openapi-core';
import { parsePointer } from '../../util/canon.ts';
import type { EngineRuleSelection, EngineRun, LintEngine } from './types.ts';
import { RESOLVER_CODES } from './ruleMap.ts';
import { packageVersion } from './version.ts';

const require = createRequire(import.meta.url);
const REDOCLY_VERSION = packageVersion(require, '@redocly/openapi-core');

class RefusingResolver extends BaseResolver {
  readonly refused: string[] = [];
  override async resolveDocument(base: string | null, ref: string): Promise<never> {
    this.refused.push(ref);
    throw new Error(`apicli: external reference refused: ${ref} (from ${base ?? ''})`);
  }
}

export class RedoclyEngine implements LintEngine {
  readonly name = 'redocly' as const;
  readonly version = `openapi-core@${REDOCLY_VERSION}`;
  async run(doc: { text: string; value: unknown; uri: string }, selection: EngineRuleSelection): Promise<EngineRun> {
    const rules: Record<string, string> = { 'no-unresolved-refs': 'error' };
    for (const c of selection.codes) rules[c] = 'error';
    const config = await createConfig({ extends: [], rules } as never);
    const resolver = new RefusingResolver();
    const t = performance.now();
    const absoluteRef = '/apispectree/assembled.yaml';
    // the root document is served from memory: pre-seed the resolver cache so it is never read from disk
    const res = await lintFromString({ source: doc.text, absoluteRef, config, externalRefResolver: resolver });
    const ms = performance.now() - t;
    const refused = [...resolver.refused];
    const findings = [];
    for (const p of res) {
      const loc = p.location?.[0];
      const pointer = loc?.pointer ?? '';
      if (RESOLVER_CODES.has(p.ruleId)) { refused.push(pointer); continue; }
      let path: (string | number)[] = [];
      try { path = parsePointer(pointer.replace(/^#/, '')); } catch { path = []; }
      findings.push({ code: p.ruleId, path, message: p.message, severity: p.severity === 'error' ? 0 : p.severity === 'warn' ? 1 : 2 });
    }
    return { engine: 'redocly', version: this.version, findings, refused: [...new Set(refused)], ms };
  }
}
