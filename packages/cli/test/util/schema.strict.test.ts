/**
 * The strict-mode guard of the schemas the CLI ships (formerly Ajv's `strict: true` in `compileJsonSchema`): each
 * built-in schema compiles under Ajv 2020 strict mode (a devDependency), which rejects unknown keywords, ignored
 * keywords and loose types, and passes the 2020-12 meta-schema check. The meta-schema alone (`@api-spec/jv`) would
 * not catch a misspelt keyword: the meta-schema allows any other member.
 */
import { Ajv2020 } from 'ajv/dist/2020.js';
import { describe, expect, it } from 'vite-plus/test';
import { STATE_SCHEMA } from '../../src/change/state.ts';
import { SCHEMAS } from '../../src/cli/catalog.ts';
import type { JsonObject } from '../../src/util/index.ts';

/** Every schema the CLI ships or validates its own files with. */
const BUILT_IN: Readonly<Record<string, JsonObject>> = { ...SCHEMAS, state: STATE_SCHEMA };

/** Ajv 2020 in strict mode; the report schema's `x-untrusted` annotation is the one keyword it adds. */
function strictAjv(): Ajv2020 {
  const ajv = new Ajv2020({ strict: true, allErrors: true });
  ajv.addKeyword('x-untrusted');
  return ajv;
}

describe('built-in schemas', () => {
  for (const [name, schema] of Object.entries(BUILT_IN))
    it(`${name} compiles in Ajv strict mode`, () => {
      expect(() => strictAjv().compile(schema)).not.toThrow();
    });

  it('covers the catalog and the state file', () => {
    expect(Object.keys(BUILT_IN).sort()).toEqual(['manifest', 'migration', 'report', 'state']);
  });

  it('catches a misspelt keyword as strict mode did', () => {
    expect(() => strictAjv().compile({ type: 'object', propertes: {} })).toThrow(/unknown keyword/);
  });
});
