import { Ajv2020 } from 'ajv/dist/2020.js';
import { describe, expect, it } from 'vite-plus/test';
import { runCli } from '../../../test/support/runCli.ts';
import { MANIFEST_SCHEMA } from '../../layout/index.ts';
import { MIGRATION_SCHEMA } from '../../migrate/index.ts';
import { tempDir } from '../../../test/support/tempDir.ts';
import { CORE_RULES, REPORT_SCHEMA } from '../../report/index.ts';
import { AGENT_NOTICE } from './rules.ts';

describe('aspec rules', () => {
  it('lists every rule with the agent notice', async () => {
    const dir = await tempDir();
    const result = await runCli(['rules'], dir.path);
    expect(result.exitCode).toBe(0);
    const lines = result.stdout.trimEnd().split('\n');
    expect(lines.length).toBeGreaterThan(CORE_RULES.length);
    expect(lines).toContain('IN-004\tE\tmanual\tconflict-markers');
    expect(lines.at(-1)).toBe(AGENT_NOTICE);
    expect(result.stderr).toBe('');
    expect(JSON.stringify(result.report?.data)).toContain('"id":"RT-002"');
  });

  it('documents one rule and lists a family', async () => {
    const dir = await tempDir();
    const one = await runCli(['rules', 'IN-003'], dir.path);
    expect(one.stdout).toContain('# IN-003 json-data-model');
    expect(one.stdout).toContain('- alias: The file uses a YAML alias.');
    expect(one.stdout).toContain(AGENT_NOTICE);
    const family = await runCli(['rules', 'RT'], dir.path);
    expect(family.stdout.split('\n').filter((line) => line.startsWith('RT-'))).toHaveLength(7);
    const wildcard = await runCli(['rules', 'IN-*'], dir.path);
    expect(wildcard.stdout).toContain('IN-006');
    expect(wildcard.stdout).not.toContain('RT-001');
  });

  it('refuses an unknown rule with IN-006', async () => {
    const dir = await tempDir();
    const result = await runCli(['rules', 'XX-999', '--report', 'json'], dir.path);
    expect(result.exitCode).toBe(2);
    expect(result.report?.findings[0]).toMatchObject({
      rule: 'IN-006',
      message: { template: 'unknown-rule' },
      actual: 'XX-999',
    });
  });

  it('prints the report schema, which validates its own report', async () => {
    const dir = await tempDir();
    const result = await runCli(['rules', '--report-schema', '--report', 'json=r.json'], dir.path);
    const schema: unknown = JSON.parse(result.stdout);
    expect(schema).toEqual(JSON.parse(JSON.stringify(REPORT_SCHEMA)));
    const ajv = new Ajv2020({ strict: true });
    ajv.addKeyword('x-untrusted');
    const validate = ajv.compile(REPORT_SCHEMA);
    expect(validate(JSON.parse(JSON.stringify(result.report)))).toBe(true);
  });

  it('offers one option per catalog schema and refuses combinations', async () => {
    const dir = await tempDir();
    const schemas = { report: REPORT_SCHEMA, manifest: { type: 'object' } };
    const manifest = await runCli(['rules', '--manifest-schema'], dir.path, { schemas });
    expect(manifest.stdout).toBe('{\n  "type": "object"\n}\n');
    const both = await runCli(['rules', '--manifest-schema', '--report-schema'], dir.path, { schemas });
    expect(both.exitCode).toBe(2);
    expect(both.report?.findings[0]).toMatchObject({
      message: { template: 'conflicting-options' },
      actual: ['manifest', 'report'],
    });
    const withRule = await runCli(['rules', 'IN-001', '--report-schema'], dir.path);
    expect(withRule.report?.findings[0]?.actual).toEqual(['report', 'IN-001']);
    const missing = await runCli(['rules', '--manifest-schema'], dir.path, { schemas: { report: REPORT_SCHEMA } });
    expect(missing.exitCode).toBe(2);
  });

  it('prints the shipped manifest and migration schemas', async () => {
    const dir = await tempDir();
    for (const [flag, schema] of [
      ['--manifest-schema', MANIFEST_SCHEMA],
      ['--migration-schema', MIGRATION_SCHEMA],
    ] as const) {
      const result = await runCli(['rules', flag], dir.path);
      expect(result.exitCode, flag).toBe(0);
      expect(JSON.parse(result.stdout)).toEqual(JSON.parse(JSON.stringify(schema)));
    }
    const rv = await runCli(['rules', 'RV-013'], dir.path);
    expect(rv.stdout).toContain('# RV-013 migration-structure');
  });
});
