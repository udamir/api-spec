/** git configuration. Reads see the effective configuration (system, global, local), because drivers and identity live there. */
import { AspecError } from '../util/index.ts';
import { firstLine, runGit, type GitContext } from './exec.ts';

const KEY = /^[A-Za-z][A-Za-z0-9-]*(\.[^\s\0=]+)*\.[A-Za-z][A-Za-z0-9-]*$/;

function checkKey(key: string): string {
  if (!KEY.test(key)) throw new AspecError('config', { rule: 'IN-006', template: 'invalid-option', actual: key });
  return key;
}

/** The effective value of a key, or `undefined` when it is not set. */
export async function configGet(ctx: GitContext, key: string): Promise<string | undefined> {
  const output = await runGit(ctx, ['config', '--get', checkKey(key)], { okExitCodes: [1], isolated: false });
  return output.exitCode === 0 ? firstLine(output) : undefined;
}

/** Sets a key in the repository's own configuration (`--local`). */
export async function configSet(ctx: GitContext, key: string, value: string): Promise<void> {
  await runGit(ctx, ['config', '--local', checkKey(key), value]);
}
