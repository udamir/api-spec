// The Redocly parity suite: Redocly CLI 2.87.0's rule unit tests and `redocly lint` e2e cases
// (`scripts/convert/redocly-tests.ts`, fixtures in `fixtures/redocly-parity`) run through `fast-lint lint --compat
// redocly --format json`. A unit case is its documents and a `redocly.yaml` with the test's rules; an e2e case is its
// directory and `redocly lint` arguments; a multi-rule case is the OpenAPI 3.x documents of a unit case (or a written
// one) with one configuration of many rules (`scripts/convert/redocly-multi-rule.ts`), where rules meet: `struct`
// skipping a node for the others, a rule's visitors nested under another type. Problems are compared by rule, severity, message, file, pointer, key and
// `from`, as multisets (D-107: Redocly's walk order is not reproduced). Every case is identical, a known difference
// (`redocly-parity-known.ts`: cause and decision), or a new difference, which fails. A known entry for one case that
// has become identical fails too, so the list stays exact.

import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vite-plus/test';

import type { CliIO } from '../../src/lint-command/io.ts';
import { run } from '../../src/lint-command/run.ts';
import { knownDifference, type ParityCase } from './redocly-parity-known.ts';

const FIXTURES = join(import.meta.dirname, '../../../lint/test/config/fixtures/redocly-parity');

export interface Problem {
  readonly ruleId: string;
  readonly severity: string;
  readonly message: string;
  readonly pointer: string;
  readonly source: string;
  readonly reportOnKey: boolean;
  readonly from?: { readonly pointer: string; readonly source: string };
}

interface UnitCase {
  readonly id: number;
  readonly file: string;
  readonly name: string;
  readonly entry: string;
  readonly documents: Readonly<Record<string, string>>;
  readonly config: unknown;
  readonly oracle: 'cli' | 'snapshot' | 'stopped';
  readonly problems: readonly Problem[];
}

interface E2eCase {
  readonly id: number;
  readonly suite: string;
  readonly name: string;
  readonly dir: string;
  readonly args: readonly string[];
  readonly files: Readonly<Record<string, string>>;
  readonly status: number | null;
  readonly stopped: boolean;
  readonly problems: readonly Problem[];
}

const read = (name: string): unknown => JSON.parse(readFileSync(join(FIXTURES, name), 'utf8'));
const UNIT = (read('unit.json') as { cases: UnitCase[] }).cases;
const MULTI = (read('multi-rule.json') as { cases: UnitCase[] }).cases;
const E2E = (read('e2e.json') as { cases: E2eCase[] }).cases;

const writeFiles = (dir: string, files: Readonly<Record<string, string>>): void => {
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
};

const ioIn = (cwd: string, out: string[]): CliIO => ({
  cwd,
  stdinIsTTY: false,
  color: false,
  errorColor: false,
  width: undefined,
  env: { NODE_ENV: 'test' },
  stdout: (text) => {
    out.push(text);
    return Promise.resolve();
  },
  stderr: () => Promise.resolve(),
  readStdin: () => Promise.resolve(''),
  readFile: (path, encoding) => readFile(path, encoding),
  writeFile: () => Promise.resolve(),
});

interface JsonPlace {
  readonly source: { readonly ref: string };
  readonly pointer?: string;
  readonly reportOnKey?: boolean;
}

interface JsonProblem {
  readonly ruleId: string;
  readonly severity: string;
  readonly message: string;
  readonly location: readonly JsonPlace[];
  readonly from?: JsonPlace;
}

/** The JSON values of a `json` output (one per API, written back to back). */
const jsonValues = (text: string): { problems?: JsonProblem[] }[] => {
  const values: { problems?: JsonProblem[] }[] = [];
  let depth = 0;
  let start = -1;
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '\\') i++;
      else if (ch === '"') quoted = false;
    } else if (ch === '"') quoted = true;
    else if (ch === '{' && depth++ === 0) start = i;
    else if (ch === '}' && --depth === 0) values.push(JSON.parse(text.slice(start, i + 1)) as { problems?: [] });
  }
  return values;
};

const problemOf = (problem: JsonProblem): Problem => {
  const [place] = problem.location;
  return {
    ruleId: problem.ruleId,
    severity: problem.severity,
    message: problem.message,
    pointer: place?.pointer ?? '#/',
    source: place?.source.ref ?? '',
    reportOnKey: place?.reportOnKey === true,
    ...(problem.from === undefined
      ? {}
      : { from: { pointer: problem.from.pointer ?? '#/', source: problem.from.source.ref } }),
  };
};

interface Linted {
  readonly status: number;
  readonly problems: readonly Problem[];
}

/** A problem with the run's directory in its message written as `{dir}`, as the fixtures have it. */
const withDirectory = (problem: Problem, dir: string): Problem => ({
  ...problem,
  message: problem.message.replaceAll(realpathSync(dir), '{dir}').replaceAll(dir, '{dir}'),
});

const lintIn = async (cwd: string, args: readonly string[]): Promise<Linted> => {
  const out: string[] = [];
  const argv = ['lint', ...args, '--compat', 'redocly', '--format', 'json', '--max-problems', '100000', '--no-cache'];
  const status = await run(argv, ioIn(cwd, out));
  const problems = jsonValues(out.join('')).flatMap((value) => (value.problems ?? []).map(problemOf));
  return { status, problems: problems.map((problem) => withDirectory(problem, cwd)) };
};

/** Redocly's `--config` is fast-lint's `--ruleset`; without a target, every `apis` root of the `redocly.yaml`. */
const argsOf = (item: E2eCase): string[] => {
  const args = item.args.flatMap((arg) =>
    arg.startsWith('--config=')
      ? ['--ruleset', arg.slice('--config='.length)]
      : [arg === '--config' ? '--ruleset' : arg],
  );
  const valued = new Set(['--ruleset', '--skip-rule', '--extends', '--skip-preprocessor', '--skip-decorator']);
  const targets = args.filter((arg, i) => !arg.startsWith('-') && !valued.has(args[i - 1] ?? ''));
  if (targets.length > 0) return args;
  const config = item.files['redocly.yaml'] ?? '';
  const roots = [...config.matchAll(/^\s+root:\s*['"]?([^'"\n]+?)['"]?\s*$/gm)].map((m) => m[1] ?? '');
  return [...roots, ...args];
};

const keyOf = (problem: Problem): string =>
  JSON.stringify([
    problem.ruleId,
    problem.severity,
    problem.message,
    problem.source.replace(/^\.\//, ''),
    problem.pointer,
    problem.reportOnKey,
    problem.from?.source.replace(/^\.\//, ''),
    problem.from?.pointer,
  ]);

const sorted = (problems: readonly Problem[]): string[] => problems.map(keyOf).sort();

type Verdict = 'identical' | 'known' | 'new';

const tally: Record<string, number> = {};
const staleKnown: string[] = [];

/** The verdict of a case and records it; a known exact entry for an identical case is stale. */
const judge = (item: ParityCase, same: boolean): Verdict => {
  const known = knownDifference(item);
  const verdict: Verdict = same ? 'identical' : known === undefined ? 'new' : 'known';
  if (same && known?.exact === true) staleKnown.push(item.key);
  tally[`${item.kind} ${verdict}`] = (tally[`${item.kind} ${verdict}`] ?? 0) + 1;
  return verdict;
};

const unitKey = (item: UnitCase): string => {
  const sameName = UNIT.filter((other) => other.file === item.file && other.name === item.name);
  const index = sameName.indexOf(item);
  return `unit:${item.file} › ${item.name}${sameName.length > 1 ? ` #${String(index + 1)}` : ''}`;
};

/** Lints a unit or multi-rule case (its documents and its `redocly.yaml`) and judges it against Redocly's problems. */
const unitTest = async (item: UnitCase, key: string, kind: 'unit' | 'multi'): Promise<void> => {
  const dir = mkdtempSync(join(tmpdir(), 'fast-lint-redocly-unit-'));
  writeFiles(dir, { ...item.documents, 'redocly.yaml': `${JSON.stringify(item.config)}\n` });
  const linted = await lintIn(dir, [item.entry, '--ruleset', 'redocly.yaml']);
  const same =
    item.oracle === 'stopped'
      ? linted.problems.length === 0
      : JSON.stringify(sorted(linted.problems)) === JSON.stringify(sorted(item.problems));
  const verdict = judge({ key, kind, file: item.file, name: item.name, config: item.config }, same);
  expect(
    verdict,
    `${key}\nexpected ${JSON.stringify(sorted(item.problems), null, 1)}\nactual ${JSON.stringify(sorted(linted.problems), null, 1)}`,
  ).not.toBe('new');
};

describe('Redocly CLI 2.87.0 rule unit tests', () => {
  for (const item of UNIT) {
    const key = unitKey(item);
    it(key, () => unitTest(item, key, 'unit'));
  }
});

describe('Redocly CLI 2.87.0 on the unit documents with many rules', () => {
  for (const item of MULTI) {
    const key = `multi:${item.file} › ${item.name} #${String(item.id)}`;
    it(key, () => unitTest(item, key, 'multi'));
  }
});

describe('Redocly CLI 2.87.0 `redocly lint` e2e cases', () => {
  for (const item of E2E) {
    const key = `e2e:${item.name}${E2E.filter((other) => other.name === item.name).length > 1 ? ` (${item.args.join(' ')})` : ''}`;
    it(key, async () => {
      const root = mkdtempSync(join(tmpdir(), 'fast-lint-redocly-e2e-'));
      const dir = join(root, item.dir);
      mkdirSync(dir, { recursive: true });
      writeFiles(dir, item.files);
      const linted = await lintIn(dir, argsOf(item));
      const same = item.stopped
        ? linted.status !== 0 && linted.problems.length === 0
        : linted.status === item.status &&
          JSON.stringify(sorted(linted.problems)) === JSON.stringify(sorted(item.problems));
      const verdict = judge(
        { key, kind: 'e2e', file: item.dir, name: item.name, config: item.files['redocly.yaml'] },
        same,
      );
      expect(
        verdict,
        `${key}\nexpected ${JSON.stringify(sorted(item.problems), null, 1)}\nactual (exit ${String(linted.status)}) ${JSON.stringify(sorted(linted.problems), null, 1)}`,
      ).not.toBe('new');
    });
  }
});

afterAll(() => {
  console.log(`Redocly parity: ${JSON.stringify(tally)}`);
  expect(staleKnown, 'known differences that are identical now').toEqual([]);
});
