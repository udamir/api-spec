/**
 * Input version detection (AD §8.2): the entry document's `openapi` field decides; Swagger 2.0, Swagger 1.x and
 * unknown versions are IN-005 with the conversion tool to run first in `expected` (`{ tool, versions }`); OpenAPI 3.2 is IT-003 in this release; an untested patch of 3.0 or 3.1 is IN-005 with `--dialect-check strict`
 * and a warning otherwise; `--no-convert` refuses anything but 3.1; `jsonSchemaDialect` must be absent or the 3.1 base.
 */
import type { Finding } from '../../report/index.ts';
import { getProp, isString, type Json, type JsonObject } from '../../util/index.ts';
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

/** The OpenAPI versions an input must be converted to before `init` (AD §8.2). */
const TARGET_VERSIONS: readonly string[] = ['3.0', '3.1'];

/**
 * The conversion tool to run first (AD §8.2 table): swagger2openapi for Swagger 2.0 (also an `openapi: 2.x` field),
 * api-spec-converter for Swagger 1.x and other API description formats; none for a later OpenAPI 3 minor (no tool
 * converts it back).
 */
function conversion(input: { readonly swagger?: Json; readonly openapi?: Json }): JsonObject {
  const versions = [...TARGET_VERSIONS];
  const value = input.swagger ?? input.openapi;
  if (isString(value) && value.startsWith('2')) return { tool: 'swagger2openapi', versions };
  if (isString(input.openapi) && input.openapi.startsWith('3.')) return { versions };
  return { tool: 'api-spec-converter', versions };
}

interface RefusalAt {
  readonly file: string;
  readonly pointer: string;
  readonly actual?: Json;
  readonly expected?: Json;
}

/** One row of `aspec rules --dialects`: an input family, its versions and what `init` does with it. */
export interface DialectRow {
  readonly input: string;
  readonly versions: readonly string[];
  readonly handling: 'native' | 'converted' | 'refused';
  /** The finding `init` reports (a refusal, or the warning for an untested patch) */
  readonly finding?: string;
  /** The conversion tool to run first */
  readonly tool?: string;
}

export interface DialectTable {
  readonly inputs: readonly DialectRow[];
  /** What the tree holds and bundles emit (AD §5.8) */
  readonly tree: { readonly openapi: string; readonly jsonSchemaDialect: string };
}

function tested(minor: string): string[] {
  return TESTED_VERSIONS.filter((version) => version.startsWith(minor));
}

/** The supported input versions and the tree dialect (AD §8.2, §11.1 `aspec rules --dialects`). */
export function dialectTable(): DialectTable {
  return {
    inputs: [
      { input: 'OpenAPI 3.1', versions: tested('3.1.'), handling: 'native' },
      { input: 'OpenAPI 3.0', versions: tested('3.0.'), handling: 'converted' },
      {
        input: 'OpenAPI 3.0 or 3.1, other patches',
        versions: ['3.0.x', '3.1.x'],
        handling: 'native',
        finding: 'IN-005',
      },
      { input: 'OpenAPI 3.2', versions: ['3.2.x'], handling: 'refused', finding: 'IT-003' },
      { input: 'Swagger 2.0', versions: ['2.0'], handling: 'refused', finding: 'IN-005', tool: 'swagger2openapi' },
      {
        input: 'Swagger 1.x, other formats',
        versions: [],
        handling: 'refused',
        finding: 'IN-005',
        tool: 'api-spec-converter',
      },
    ],
    tree: { openapi: '3.1.0', jsonSchemaDialect: BASE_DIALECT },
  };
}

function refusal(rule: string, template: string, input: RefusalAt): never {
  throw new InitStop([initFinding(rule, { template, ...input })]);
}

/** IN-005 for Swagger 2.0 and Swagger 1.x inputs, with the conversion tool. */
function refuseSwagger(value: JsonObject, file: string): void {
  const swagger = getProp(value, 'swagger');
  if (swagger !== undefined)
    refusal('IN-005', 'swagger-2', { file, pointer: '/swagger', actual: swagger, expected: conversion({ swagger }) });
  const legacy = getProp(value, 'swaggerVersion');
  if (legacy !== undefined)
    refusal('IN-005', 'swagger-1', { file, pointer: '/swaggerVersion', actual: legacy, expected: conversion({}) });
}

function minorOf(value: JsonObject, file: string): { readonly minor: string; readonly version: string } {
  refuseSwagger(value, file);
  const openapi = getProp(value, 'openapi') ?? null;
  const version = isString(openapi) ? openapi : '';
  const minor = MINOR.exec(version)?.[1];
  if (minor === undefined)
    refusal('IN-005', 'unknown', { file, pointer: '/openapi', actual: openapi, expected: conversion({ openapi }) });
  if (minor === '2') refusal('IT-003', 'version-3.2', { file, pointer: '/openapi', actual: version });
  return { minor, version };
}

function dialectFinding(value: JsonObject, options: VersionOptions): Finding[] {
  const dialect = getProp(value, 'jsonSchemaDialect');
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
export function detectVersion(value: JsonObject, options: VersionOptions): DetectedVersion {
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
