import { describe, expect, it } from 'vite-plus/test';
import { equalityGate } from '../../../src/compare/index.ts';
import { getAtPointer, type JsonObject } from '../../../src/util/index.ts';
import { convert30 } from '../../../src/init/convert/convert30.ts';
import { convertSchema } from '../../../src/init/convert/schema30.ts';

const body = { body: true, media: 'application/octet-stream' };
const plain = { body: false, media: 'application/octet-stream' };

describe('convertSchema (C30-02 to C30-12)', () => {
  it('converts nullable with a type, an enum, a composition, false, or alone', () => {
    expect(convertSchema({ type: 'string', nullable: true }, plain, false)).toMatchObject({
      value: { type: ['string', 'null'] },
      rules: ['C30-02'],
    });
    expect(convertSchema({ type: ['string', 'null'], nullable: true }, plain, false).value).toEqual({
      type: ['string', 'null'],
    });
    expect(convertSchema({ enum: ['a', null], nullable: true }, plain, false)).toMatchObject({
      value: { enum: ['a', null] },
      rules: ['C30-03'],
    });
    expect(convertSchema({ type: 'string', enum: ['a'], nullable: true }, plain, false).value).toEqual({
      type: ['string', 'null'],
      enum: ['a', null],
    });
    expect(convertSchema({ allOf: [{ type: 'string' }], nullable: true }, plain, false)).toMatchObject({
      value: { anyOf: [{ allOf: [{ type: 'string' }] }, { type: 'null' }] },
      rules: ['C30-04'],
    });
    expect(convertSchema({ type: 'string', nullable: false }, plain, false)).toMatchObject({
      value: { type: 'string' },
      rules: ['C30-05'],
    });
    expect(convertSchema({ description: 'x', nullable: true }, plain, false)).toMatchObject({
      value: { description: 'x' },
      rules: ['C30-05'],
    });
  });

  it('converts boolean exclusive bounds and schema examples', () => {
    expect(
      convertSchema({ minimum: 1, exclusiveMinimum: true, maximum: 9, exclusiveMaximum: false }, plain, false),
    ).toMatchObject({
      value: { exclusiveMinimum: 1, maximum: 9 },
      rules: ['C30-06', 'C30-06'],
    });
    expect(convertSchema({ exclusiveMinimum: true }, plain, false).value).toEqual({});
    expect(convertSchema({ exclusiveMinimum: 3 }, plain, false).rules).toEqual([]);
    expect(convertSchema({ example: 1 }, plain, false)).toMatchObject({ value: { examples: [1] }, rules: ['C30-07'] });
    expect(convertSchema({ example: 1, examples: [2] }, plain, false).rules).toEqual([]);
  });

  it('converts binary and byte formats in bodies only', () => {
    expect(
      convertSchema({ type: 'string', format: 'binary' }, { body: true, media: 'image/png' }, false).value,
    ).toEqual({
      type: 'string',
      contentMediaType: 'image/png',
    });
    expect(convertSchema({ format: 'byte' }, body, false)).toMatchObject({
      value: { contentEncoding: 'base64' },
      rules: ['C30-09'],
    });
    expect(convertSchema({ type: 'string', format: 'binary' }, plain, false).rules).toEqual([]);
    expect(convertSchema({ type: 'integer', format: 'binary' }, body, false).rules).toEqual([]);
    expect(convertSchema({ type: 'string', format: 'date' }, body, false).rules).toEqual([]);
  });

  it('drops validation siblings next to $ref unless kept, and keeps annotations', () => {
    const node = { $ref: '#/components/schemas/A', maxLength: 3, description: 'd', 'x-k': 1, nullable: true };
    const dropped = convertSchema(node, plain, false);
    expect(dropped.rules).toEqual(['C30-12', 'C30-04']);
    expect(dropped.validationSiblings).toEqual(['maxLength']);
    expect(dropped.annotationSiblings).toEqual(['description']);
    expect(dropped.value).toEqual({
      anyOf: [{ $ref: '#/components/schemas/A', description: 'd', 'x-k': 1 }, { type: 'null' }],
    });
    expect(convertSchema(node, plain, true).rules).toEqual(['C30-04']);
  });
});

const locate = (pointer: string): { file: string; pointer: string } => ({ file: 'in.yaml', pointer });

describe('convert30', () => {
  it('converts multipart parts by their encoding and reports changes bottom-up', () => {
    const doc: JsonObject = {
      openapi: '3.0.0',
      info: { title: 'T', version: '1' },
      paths: {
        '/u': {
          post: {
            parameters: [{ name: 'q', in: 'query', schema: { type: 'string', format: 'binary' } }],
            requestBody: {
              content: {
                'multipart/form-data': {
                  schema: {
                    type: 'object',
                    properties: { a: { type: 'string', format: 'binary' }, b: { type: 'string', format: 'binary' } },
                  },
                  encoding: { a: { contentType: 'image/png' }, b: { style: 'form' } },
                },
                'text/plain': { schema: { type: 'string', format: 'binary' } },
              },
            },
            responses: { '200': { description: 'ok', headers: { H: { schema: { type: 'string', format: 'byte' } } } } },
          },
        },
      },
      components: { schemas: { File: { type: 'string', format: 'binary', nullable: true } } },
    };
    const converted = convert30(doc, { keepSiblings: false, locate });
    const props = getAtPointer(converted.doc, '/paths/~1u/post/requestBody');
    expect(props).toMatchObject({
      content: {
        'multipart/form-data': {
          schema: {
            properties: { a: { contentMediaType: 'image/png' }, b: { contentMediaType: 'application/octet-stream' } },
          },
        },
        'text/plain': { schema: { contentMediaType: 'text/plain' } },
      },
    });
    expect(converted.conversions.map((change) => change.rule)).toEqual([
      'C30-08',
      'C30-08',
      'C30-08',
      'C30-08',
      'C30-02',
      'C30-01',
    ]);
    const result = equalityGate({
      mode: 'planned',
      before: doc,
      after: converted.doc,
      planned: converted.conversions.map((change) => ({ type: 'conversion', ...change })),
    });
    expect(result.differences).toEqual([]);
  });

  it('turns x-webhooks into webhooks with a root conversion the gate can apply', () => {
    const doc: JsonObject = {
      openapi: '3.0.3',
      info: { title: 'T', version: '1' },
      'x-webhooks': { born: { post: { responses: { '200': { description: 'ok' } } } } },
    };
    const converted = convert30(doc, { keepSiblings: false, locate });
    expect(converted.doc['webhooks']).toEqual(doc['x-webhooks']);
    expect(converted.conversions.map((change) => [change.rule, change.pointer])).toEqual([
      ['C30-01', '/openapi'],
      ['C30-10', ''],
    ]);
    const planned = converted.conversions.map((change) => ({ type: 'conversion' as const, ...change }));
    expect(equalityGate({ mode: 'planned', before: doc, after: converted.doc, planned }).equal).toBe(true);
  });

  it('reports $ref siblings as RF-005 at the input location', () => {
    const doc: JsonObject = {
      openapi: '3.0.3',
      info: { title: 'T', version: '1' },
      components: {
        schemas: { A: { type: 'string' }, B: { $ref: '#/components/schemas/A', title: 't', minLength: 1 } },
      },
    };
    const dropped = convert30(doc, { keepSiblings: false, locate });
    expect(dropped.findings.map((finding) => [finding.message.template, finding.level, finding.location.file])).toEqual(
      [
        ['annotation-kept', 'I', 'in.yaml'],
        ['validation-dropped', 'W', 'in.yaml'],
      ],
    );
    const kept = convert30(doc, { keepSiblings: true, locate });
    expect(kept.findings.map((finding) => finding.message.template)).toEqual(['annotation-kept', 'validation-kept']);
  });
});
