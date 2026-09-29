// Build the esbuild bundles (DD §3). The merge driver is bundled separately so its cold start stays small.
// Other bundles (the full CLI, dist/apicli.mjs) are added by their owners.
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = dirname(fileURLToPath(import.meta.url));

export async function buildMergeDriver(outfile = join(root, 'dist', 'apicli-merge-file.mjs')) {
  await build({
    entryPoints: [join(root, 'src/merge/driverMain.ts')],
    outfile,
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    minify: true,
    legalComments: 'none',
    banner: { js: '#!/usr/bin/env node\nimport { createRequire as __cr } from "node:module"; const require = __cr(import.meta.url);' },
    logLevel: 'warning',
  });
  return outfile;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const f = await buildMergeDriver();
  console.log(`built ${f}`);
}
