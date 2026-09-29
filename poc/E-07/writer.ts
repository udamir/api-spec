/**
 * Child process for TC-E07-10: writes the output set for the E-07 tree, optionally with a changed description
 * (variant v2) and a busy wait before every rename, so the parent can kill it between renames.
 * Run with: node --experimental-transform-types poc/E-07/writer.ts <outDir> <v1|v2> <slowMs>
 */
import { MemoryStore } from '../../src/store/store.ts';
import { loadTree } from '../../src/layout/tree.ts';
import { bundleTree, writeOutputSet } from '../../src/bundle/bundle.ts';
import { e07TreeFiles } from './fixture.ts';

const [outDir, variant, slow] = process.argv.slice(2);
const files = e07TreeFiles();
if (variant === 'v2') files['api/openapi.yaml'] = files['api/openapi.yaml']!.replace('title: Orders API', 'title: Orders API v2');
const tree = await loadTree(new MemoryStore(files));
const render = await bundleTree(tree, { allof: 'merge' });
const generator = await bundleTree(tree, { allof: 'keep' });
const wait = Number(slow ?? 0);
await writeOutputSet(tree, outDir!, [
  { name: 'render', file: 'orders-api.yaml', text: render.text, sourceMap: render.sourceMap('orders-api.yaml') },
  { name: 'generator', file: 'orders-api.generator.yaml', text: generator.text },
], {
  beforeRename: (i) => {
    process.stdout.write(`rename ${i}\n`);
    const t = Date.now() + wait;
    while (Date.now() < t) { /* busy wait to widen the window between renames */ }
  },
});
process.stdout.write('done\n');
