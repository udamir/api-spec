/** Child-process probe for TC-E13-12: cold run time and peak RSS of one engine on the 500-operation tree. */
import { MemoryStore } from '../../src/store/store.ts';
import { loadTree } from '../../src/layout/tree.ts';
import { buildLintDocument } from '../../src/lint/lintDoc.ts';
import { codesFor } from '../../src/lint/engines/ruleMap.ts';
import { generateTree } from '../../test/harness/treeGen.ts';

const name = process.argv[2] as 'spectral' | 'redocly';
const t = await loadTree(new MemoryStore(Object.fromEntries(generateTree({ operations: 500, schemaFiles: 2000, seed: 13 }))));
const ld = buildLintDocument(t);
const text = ld.text;
const rssBefore = process.resourceUsage().maxRSS;
const engine = name === 'spectral' ? new (await import('../../src/lint/engines/spectral.ts')).SpectralEngine() : new (await import('../../src/lint/engines/redocly.ts')).RedoclyEngine();
const r = await engine.run({ text, value: ld.doc, uri: ld.uri }, { codes: codesFor(name) });
const rssAfter = process.resourceUsage().maxRSS;
process.stdout.write(JSON.stringify({ engine: name, coldMs: Math.round(r.ms), peakRssMB: Math.round(rssAfter / 1024), rssGrowthMB: Math.round((rssAfter - rssBefore) / 1024), findings: r.findings.length }) + '\n');
