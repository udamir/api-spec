// Spectral's CLI harness (test/fixtures/spectral-harness, 69 scenarios converted from Spectral 6.17.1) run against the
// `fast-lint` command from source: each scenario's assets are written to a fresh directory, its command runs there
// through a shell with `{fast-lint}` replaced by the command (with `--spectral-compat`), and stdout and stderr (line breaks removed, as upstream's
// suite compares them) and the exit status are compared with what the Spectral 6.17.1 CLI printed. Every scenario that
// differs is listed in KNOWN with its cause.

import { spawn } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, extname, join, relative } from 'node:path';
import { afterAll, describe, expect, it } from 'vite-plus/test';

const FIXTURES = join(import.meta.dirname, 'fixtures/spectral-harness');
const MAIN = join(import.meta.dirname, '../../src/lint-command/main.ts');
/** The reporters' Spectral compatibility mode (D-11): the harness compares output with Spectral's byte for byte. */
const COMMAND = `'${process.execPath}' --conditions=source '${MAIN}' --spectral-compat`;
const CACHE = realpathSync(mkdtempSync(join(tmpdir(), 'fast-lint-harness-cache-')));

interface Fixture {
  readonly id: string;
  readonly command: string;
  readonly assets: Readonly<Record<string, string>>;
  readonly env?: Readonly<Record<string, string>>;
  readonly spectral: {
    readonly stdout?: string;
    readonly stderr?: string;
    readonly status?: number;
    readonly skipped?: string;
  };
}

const D25 = 'D-25 (reporters): fast-lint names itself as the tool';
const D07 = 'D-07: a rule function that throws gives a rule-error result; Spectral aborts the lint (exit 2)';
const USAGE =
  "usage error: fast-lint prints its own help (name fast-lint, its options) and exits 2 (task brief: usage errors exit 2); yargs prints Spectral's help and exits 1";

/** Scenarios whose output differs from Spectral's, with the cause. */
const KNOWN: Readonly<Record<string, string>> = {
  'spectral-harness/custom-ref-resolver': '--resolver (a json-ref-resolver instance) is not supported (out of scope)',
  'spectral-harness/documentation-url/results-format-html': `${D25}: no generation date in the html report`,
  'spectral-harness/formats/results-format-html': `${D25}: no generation date in the html report`,
  'spectral-harness/documentation-url/results-format-sarif': `${D25}: SARIF tool.driver name fast-lint`,
  'spectral-harness/formats/results-format-sarif': `${D25}: SARIF tool.driver name fast-lint`,
  'spectral-harness/formats/too-few-outputs': USAGE,
  'spectral-harness/formats/too-many-outputs': USAGE,
  'spectral-harness/formats/unmatched-outputs': USAGE,
  'spectral-harness/strict-commands': USAGE,
  'spectral-harness/strict-options': USAGE,
  'spectral-harness/https-custom-functions': 'remote modules imported by a ruleset are never run (D-33, out of scope)',
  'spectral-harness/proxy-agent': 'remote references are not fetched (D-06) and PROXY is not read (out of scope)',
  'spectral-harness/runtime-errors': D07,
  'spectral-harness/no-ruleset':
    'D-42: without a ruleset, documents are linted with the built-in ruleset of their format (a note on stderr); Spectral fails with exit 2',
};

const listFixtures = (directory: string): Fixture[] =>
  readdirSync(directory)
    .sort()
    .flatMap((name) => {
      const path = join(directory, name);
      if (statSync(path).isDirectory()) return listFixtures(path);
      return name.endsWith('.json') ? [JSON.parse(readFileSync(path, 'utf8')) as Fixture] : [];
    });

/** upstream applyReplacements: `{key}` → value for known keys. */
const replace = (text: string, values: Readonly<Record<string, string>>): string =>
  text.replace(/{([^}]+)}/g, (match, key: string) => values[key] ?? match);

/** upstream loadAssets: every asset path into the environment, then each asset written with replacements. */
const writeAssets = (directory: string, fixture: Fixture): Record<string, string> => {
  const values: Record<string, string> = { __dirname: directory };
  for (const name of Object.keys(fixture.assets)) {
    const key = name === 'document' ? 'document' : `asset:${name}`;
    const file = join(directory, name);
    values[key] = file;
    values[`${key}|no-ext`] = file.slice(0, file.length - extname(basename(name)).length);
    values[`${key}|filename|no-ext`] = basename(name);
  }
  for (const [name, content] of Object.entries(fixture.assets)) {
    const file = join(directory, name);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, replace(content, values));
  }
  return values;
};

interface Run {
  readonly stdout: string;
  readonly stderr: string;
  readonly status: number | null;
}

const execute = (command: string, cwd: string, env: Readonly<Record<string, string>>): Promise<Run> =>
  new Promise((resolve) => {
    const child = spawn(command, {
      shell: true,
      cwd,
      env: { PATH: process.env['PATH'] ?? '', FAST_LINT_CACHE_DIR: CACHE, ...env },
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk: Buffer) => (stdout += chunk.toString()));
    child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString()));
    child.on('close', (status) => resolve({ stdout, stderr, status }));
  });

const DEPRECATION = /^\((?:node:\d+\) \[DEP\d+\] DeprecationWarning:|Use `.*--trace-deprecation)/;
const flat = (text: string): string => text.replace(/\r?\n+/g, '');
const stripWarnings = (text: string): string =>
  text
    .split(/\r?\n/)
    .filter((line) => !DEPRECATION.test(line) && !line.includes('ExperimentalWarning'))
    .join('\n')
    .trim();

/** upstream suite.ts: SARIF without the tool version. */
const withoutSarifVersion = (text: string): string => {
  try {
    const parsed = JSON.parse(text) as { $schema?: string; runs?: { tool?: { driver?: { version?: string } } }[] };
    if (parsed.$schema?.includes('sarif') !== true) return text;
    for (const run of parsed.runs ?? []) delete run.tool?.driver?.version;
    return JSON.stringify(parsed, null, 2);
  } catch {
    return text;
  }
};

/**
 * Scenarios that name a file that does not exist: `aspec lint` exits 3 there (aspec's exit codes, AD §16.7), where
 * Spectral (and fast-lint before the move into aspec) exits 2; the output is the same.
 */
const MISSING_FILE: ReadonlySet<string> = new Set([
  'spectral-harness/fail-on-unmatched-glob-patterns',
  'spectral-harness/invalid-custom-ref-resolver',
]);

const statusOf = (fixture: Fixture): number | undefined =>
  MISSING_FILE.has(fixture.id) && fixture.spectral.status === 2 ? 3 : fixture.spectral.status;

const differences = (fixture: Fixture, run: Run, values: Readonly<Record<string, string>>): string[] => {
  const expected = fixture.spectral;
  const sarif = /--format=sarif\b/.test(fixture.command);
  const out = (text: string): string => flat(sarif ? withoutSarifVersion(text) : text);
  const reasons: string[] = [];
  if (out(run.stdout.trim()) !== out(replace(expected.stdout ?? '', values)))
    reasons.push(`stdout:\n${run.stdout}\n--- spectral:\n${replace(expected.stdout ?? '', values)}`);
  if (flat(stripWarnings(run.stderr)) !== flat(replace(expected.stderr ?? '', values)))
    reasons.push(`stderr:\n${run.stderr}\n--- spectral:\n${replace(expected.stderr ?? '', values)}`);
  if (run.status !== statusOf(fixture))
    reasons.push(`status ${String(run.status)}, spectral ${String(expected.status)}`);
  return reasons;
};

const runFixture = async (fixture: Fixture): Promise<string[]> => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'fast-lint-harness-')));
  const directory = join(base, 'scenario');
  mkdirSync(directory);
  try {
    const values = writeAssets(directory, fixture);
    const command = replace(fixture.command.split('{fast-lint}').join(COMMAND), values);
    return differences(fixture, await execute(command, directory, fixture.env ?? {}), values);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
};

const fixtures = listFixtures(FIXTURES);
const outcomes: { id: string; reasons: readonly string[] }[] = [];

describe.concurrent('Spectral CLI harness', () => {
  for (const fixture of fixtures) {
    const test = fixture.spectral.skipped === undefined ? it : it.skip;
    test(fixture.id, async () => {
      const reasons = await runFixture(fixture);
      outcomes.push({ id: fixture.id, reasons });
      if (reasons.length > 0 && process.env['SHOW'] !== undefined)
        console.log(`DIFF ${fixture.id}\n${reasons.join('\n')}`);
      if (KNOWN[fixture.id] === undefined) expect(reasons).toEqual([]);
      else expect(reasons).not.toEqual([]);
    });
  }
  afterAll(() => {
    rmSync(CACHE, { recursive: true, force: true });
    const passed = outcomes.filter((outcome) => outcome.reasons.length === 0).length;
    console.log(
      `Spectral CLI harness: ${String(passed)}/${String(fixtures.length)} identical to Spectral 6.17.1 (${String(outcomes.length)} run, ${String(fixtures.length - outcomes.length)} not recordable here)`,
    );
    if (process.env['SHOW'] !== undefined) console.log(relative(process.cwd(), FIXTURES));
  });
});
