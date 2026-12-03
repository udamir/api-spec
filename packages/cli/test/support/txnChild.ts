/**
 * Child process for real-crash tests of the journal: commits a fixed set of changes under the root given as the first
 * argument. The crash point and mode come from `ASPEC_CRASHPOINT` / `ASPEC_CRASHPOINT_MODE` (`kill` sends SIGKILL).
 */
import { commitJournaled } from '../../src/txn/index.ts';
import { CRASH_CHANGES } from './txnFixture.ts';

const [root] = process.argv.slice(2);
if (root === undefined) throw new Error('usage: txnChild <root>');
await commitJournaled({ root, id: 'child', command: 'test', changes: CRASH_CHANGES });
