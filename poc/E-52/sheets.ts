/**
 * E-52 decision sheets from track M's inference report (test/fixtures/cbridge-entity/inference-report.json): the
 * entity review sheet (TC-E52-01) and the difference decision sheet (TC-E52-02). Generated, so that the team decides
 * on exactly what inference produced.
 */
import { existsSync, readFileSync } from 'node:fs';
import { codePointCompare } from '../../src/util/canon.ts';

interface Report {
  counts?: Record<string, unknown>;
  entities?: { name: string; kind?: string; folders?: string[]; fields?: string[]; views?: { name: string; file?: string; payloads?: number; operations?: string[] }[] }[];
  conflicts?: { entity: string; field: string; kind: string; decision?: boolean; definitions: { schema: unknown; operations: string[] }[] }[];
  folderConflicts?: { folder: string; field: string; kind: string; definitions: { schema: unknown; operations: string[] }[] }[];
}

export function readInferenceReport(path: string): Report | undefined {
  return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) as Report : undefined;
}

const cell = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ');
const short = (v: unknown) => cell(JSON.stringify(v)).slice(0, 160);

export function entitySheet(r: Report): string {
  const es = [...(r.entities ?? [])].sort((a, b) => codePointCompare(a.name, b.name));
  const out = [
    '# TC-E52-01 entity review sheet', '',
    `Generated from the inference report (${es.length} entities). For each entity: agree, rename, merge with another entity, split, or "not an entity" (keep the payloads in \`_schemas/\`). Record who decided and the time spent in the last columns.`, '',
    '| # | Entity | Kind | Fields | Views (operations) | Decision (agree / rename / merge / split / not an entity) | Notes | Decided by | Minutes |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- |',
  ];
  es.forEach((e, i) => out.push(`| ${i + 1} | ${e.name} | ${e.kind ?? ''} | ${cell((e.fields ?? []).join(', '))} | ${cell((e.views ?? []).map((v) => `${v.name} (${v.operations?.length ?? 0})`).join(', '))} |  |  |  |  |`));
  return out.join('\n') + '\n';
}

export function differenceSheet(r: Report): string {
  const cs = [...(r.conflicts ?? [])].sort((a, b) => codePointCompare(`${a.entity}.${a.field}`, `${b.entity}.${b.field}`));
  const fc = [...(r.folderConflicts ?? [])].sort((a, b) => codePointCompare(`${a.folder} ${a.field}`, `${b.folder} ${b.field}`));
  const out = [
    '# TC-E52-02 difference decision sheet', '',
    `Generated from the inference report: ${cs.length} field definitions that differ between payloads of one entity, and ${fc.length} differences inside one folder. Decide each as **deliberate** (keep: a view tightening or an endpoint override) or **bug** (fix: one definition wins, recorded as a planned change with this sheet's ID, E-33 TC-02). Record the time per decision.`, '',
    '## Entity field differences', '',
    '| ID | Entity.field | Kind | Definitions (operations) | Decision (deliberate / bug) | Winning definition or override | Decided by | Minutes |',
    '| --- | --- | --- | --- | --- | --- | --- | --- |',
  ];
  cs.forEach((c, i) => out.push(`| D-${String(i + 1).padStart(3, '0')} | ${c.entity}.${c.field} | ${c.kind} | ${c.definitions.map((d) => `${short(d.schema)} (${d.operations.length}: ${cell(d.operations.slice(0, 3).join(', '))}${d.operations.length > 3 ? ', …' : ''})`).join('<br>')} |  |  |  |  |`));
  out.push('', '## In-folder differences', '', '| ID | Folder field | Kind | Definitions (operations) | Decision (deliberate / bug) | Winning definition or override | Decided by | Minutes |', '| --- | --- | --- | --- | --- | --- | --- | --- |');
  fc.forEach((c, i) => out.push(`| F-${String(i + 1).padStart(3, '0')} | ${cell(c.folder)} ${c.field} | ${c.kind} | ${c.definitions.map((d) => `${short(d.schema)} (${d.operations.length}: ${cell(d.operations.slice(0, 3).join(', '))}${d.operations.length > 3 ? ', …' : ''})`).join('<br>')} |  |  |  |  |`));
  return out.join('\n') + '\n';
}
