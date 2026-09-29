/**
 * Spectral adapter (DD §6.10.3). The pinned `oas` ruleset is filtered to the rule map; the document is one in-memory
 * YAML document; the resolver refuses every external reference (a resolver call is an internal defect).
 */
import { createRequire } from 'node:module';
import type { EngineRuleSelection, EngineRun, LintEngine } from './types.ts';
import { RESOLVER_CODES } from './ruleMap.ts';
import { packageVersion } from './version.ts';

const require = createRequire(import.meta.url);
const core = require('@stoplight/spectral-core') as { Spectral: new (o?: object) => SpectralLike; Document: new (text: string, parser: unknown, uri: string) => unknown };
const Parsers = require('@stoplight/spectral-parsers') as { Yaml: unknown };
const rulesets = require('@stoplight/spectral-rulesets') as { oas: unknown };
// the ref resolver is a dependency of spectral-core; resolve it from there (no new dependency)
const requireFromCore = createRequire(require.resolve('@stoplight/spectral-core'));
const refResolver = requireFromCore('@stoplight/spectral-ref-resolver') as { Resolver: new (o: object) => unknown };
const SPECTRAL_VERSION = packageVersion(require, '@stoplight/spectral-core');
const RULESETS_VERSION = packageVersion(require, '@stoplight/spectral-rulesets');

interface SpectralLike {
  setRuleset(r: unknown): void;
  run(doc: unknown): Promise<{ code: string | number; path: (string | number)[]; message: string; severity: number }[]>;
}

export class SpectralEngine implements LintEngine {
  readonly name = 'spectral' as const;
  readonly version = `spectral-core@${SPECTRAL_VERSION}+rulesets@${RULESETS_VERSION}`;
  async run(doc: { text: string; value: unknown; uri: string }, selection: EngineRuleSelection): Promise<EngineRun> {
    const refused: string[] = [];
    const refuse = { resolve: (ref: { toString(): string }) => { refused.push(String(ref)); return Promise.reject(new Error(`apicli: external reference refused: ${String(ref)}`)); } };
    const resolver = new refResolver.Resolver({ resolvers: { file: refuse, http: refuse, https: refuse } });
    const spectral = new core.Spectral({ resolver });
    const rules: Record<string, boolean> = {};
    for (const c of selection.codes) rules[c] = true;
    spectral.setRuleset({ extends: [[rulesets.oas, 'off']], rules });
    const t = performance.now();
    const res = await spectral.run(new core.Document(doc.text, Parsers.Yaml, doc.uri));
    const ms = performance.now() - t;
    const findings = res
      .filter((r) => !RESOLVER_CODES.has(String(r.code)) && String(r.code) !== 'unrecognized-format')
      .map((r) => ({ code: String(r.code), path: r.path, message: r.message, severity: r.severity }));
    for (const r of res) if (RESOLVER_CODES.has(String(r.code))) refused.push(r.path.join('.'));
    return { engine: 'spectral', version: this.version, findings, refused: [...new Set(refused)], ms };
  }
}
