/**
 * E-51 probe: every entity-model output of the harness tree (both layouts), hashed. Run in separate processes with
 * different TZ / LANG / locale settings; the hashes must be identical (TC-E51-05).
 */
import { sha256 } from '../../src/util/canon.ts';
import { bundleOutputs } from '../../src/bundle/bundle.ts';
import { generateTs } from '../../src/codegen/ts.ts';
import { generateJava } from '../../src/codegen/java.ts';
import { modelDocs } from '../../src/render/modelDocs.ts';
import { entityTree } from '../E-36/fixture.ts';
import { foldersTree, withRootIndex } from './layouts.ts';

export async function hashes(): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const trees = { paths: await entityTree(), pathsIndex: await withRootIndex(), folders: await foldersTree() };
  for (const [name, t] of Object.entries(trees)) {
    const [keep, merge] = await bundleOutputs(t, [{ allof: 'keep' }, { allof: 'merge' }]);
    out[`${name}.generator`] = sha256(keep!.text);
    out[`${name}.render`] = sha256(merge!.text);
    out[`${name}.generator.map`] = sha256(JSON.stringify(keep!.sourceMap('g')));
    if (name === 'paths') {
      out['ts'] = sha256(JSON.stringify(generateTs(keep!.doc!).files));
      out['java'] = sha256(JSON.stringify(generateJava(keep!.doc!).files));
      out['docs'] = sha256(JSON.stringify(modelDocs(t, keep!.doc!, keep!.views!)));
    }
  }
  return out;
}

if (process.argv[1] && process.argv[1].endsWith('probe.ts')) {
  void hashes().then((h) => process.stdout.write(JSON.stringify({ hashes: h, env: { tz: Intl.DateTimeFormat().resolvedOptions().timeZone, locale: Intl.DateTimeFormat().resolvedOptions().locale } }) + '\n'));
}
