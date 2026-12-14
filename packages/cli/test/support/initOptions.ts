/** Options of `runInit` for tests: the CLI defaults except `mode` (isolated: most tests exercise copies), writing into `out`, without git setup. */
import type { InitOptions } from '../../src/init/index.ts';

export function initOptions(out: string, overrides: Partial<InitOptions> = {}): InitOptions {
  return {
    cwd: out,
    out,
    mode: 'isolated',
    localTypes: false,
    refSiblings: 'drop',
    convert: true,
    dialectCheck: 'warn',
    extractInline: 'objects',
    dropUnused: false,
    operationIds: new Map(),
    nameMap: new Map(),
    allowRemote: false,
    collapseGenerated: false,
    gitSetup: false,
    dryRun: false,
    ...overrides,
  };
}
