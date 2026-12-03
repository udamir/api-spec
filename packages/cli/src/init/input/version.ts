/**
 * Input version detection (AD §8.2): the entry document's `openapi` field decides; Swagger 2.0 and unknown versions are
 * IN-005; OpenAPI 3.2 is IT-003 in this release; an untested patch of 3.0 or 3.1 is IN-005 with `--dialect-check strict`
 * and a warning otherwise; `--no-convert` refuses anything but 3.1; `jsonSchemaDialect` must be absent or the 3.1 base.
 */
import type { Finding } from '../../report/index.ts';
import { getProp, isJsonObject, isString, type Json } from '../../util/index.ts';
import { InitStop, initFinding } from '../findings.ts';

export type SourceDialect = '3.0' | '3.1';

export interface DetectedVersion {
  readonly dialect: SourceDialect;
  /** The `openapi` field as written (`3.0.3`) */
  readonly version: string;
  /** Warnings (untested patch, dialect with `--dialect-check warn`) */
  readonly findings: readonly Finding[];
}

export interface VersionOptions {
  readonly file: string;
  readonly convert: boolean;
  readonly strict: boolean;
}

/** Patches the CLI is qualified against (`aspec rules --dialects` would list them). */
export const TESTED_VERSIONS: readonly string[] = ['3.0.0', '3.0.1', '3.0.2', '3.0.3', '3.0.4', '3.1.0', '3.1.1'];
export const BASE_DIALECT = 'https://spec.openapis.org/oas/3.1/dialect/base';

const MINOR = /^3\.([0-2])\.\d+$/;

function refusal(rule: string, template: string, input: { file: string; pointer: string; actual?: Json }): never {
  throw new InitStop([initFinding(rule, { template, ...input })]);
}

function minorOf(value: Json, file: string): { readonly minor: string; readonly version: string } {
  if (isJsonObject(value) && getProp(value, 'swagger') !== undefined)
    refusal('IN-005', 'swagger-2', { file, pointer: '/swagger', actual: getProp(value, 'swagger') ?? null });
  const openapi = isJsonObject(value) ? getProp(value, 'openapi') : undefined;
  const minor = isString(openapi) ? MINOR.exec(openapi)?.[1] : undefined;
  if (minor === undefined) refusal('IN-005', 'unknown', { file, pointer: '/openapi', actual: openapi ?? null });
  if (minor === '2') refusal('IT-003', 'version-3.2', { file, pointer: '/openapi', actual: openapi ?? null });
  return { minor, version: String(openapi) };
}

function dialectFinding(value: Json, options: VersionOptions): Finding[] {
  const dialect = isJsonObject(value) ? getProp(value, 'jsonSchemaDialect') : undefined;
  if (dialect === undefined || dialect === BASE_DIALECT) return [];
  const level = options.strict ? 'E' : 'W';
  return [
    initFinding('IN-005', {
      template: 'json-schema-dialect',
      file: options.file,
      pointer: '/jsonSchemaDialect',
      actual: dialect,
      expected: BASE_DIALECT,
      level,
    }),
  ];
}

/**
 * The input's dialect; a refusal (`IN-005`, `IT-003`) stops the pipeline. Warnings are returned with the version.
 */
export function detectVersion(value: Json, options: VersionOptions): DetectedVersion {
  const { minor, version } = minorOf(value, options.file);
  const dialect: SourceDialect = minor === '0' ? '3.0' : '3.1';
  if (dialect === '3.0' && !options.convert)
    refusal('IN-005', 'no-convert', { file: options.file, pointer: '/openapi', actual: version });
  const untested = TESTED_VERSIONS.includes(version)
    ? []
    : [
        initFinding('IN-005', {
          template: 'untested-patch',
          file: options.file,
          pointer: '/openapi',
          actual: version,
          expected: [...TESTED_VERSIONS],
          level: options.strict ? 'E' : 'W',
        }),
      ];
  return { dialect, version, findings: [...untested, ...dialectFinding(value, options)] };
}
