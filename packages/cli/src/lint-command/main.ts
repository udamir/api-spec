#!/usr/bin/env node
// The command group run from source (`pnpm lint:dev`; aspec runs it as `aspec lint`). Enables the compile cache first
// (design 02 §2.11), then loads the command.

import module from 'node:module';
import packageJson from '../../package.json' with { type: 'json' };
import { compileCacheDirectory } from './cacheDir.ts';

const argv = process.argv.slice(2);
const directory = compileCacheDirectory(argv, process.env, process.cwd(), packageJson.version);
if (directory !== undefined) module.enableCompileCache(directory);
const [{ run }, { processIO }] = await Promise.all([import('./run.ts'), import('./io.ts')]);
const status = await run(argv, processIO(process));
if (directory !== undefined) module.flushCompileCache();
process.exit(status);
