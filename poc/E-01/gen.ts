/** Seeded generators of realistic tree nodes for E-01 and E-30 (deterministic across platforms). */

export function rng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13; s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5; s >>>= 0;
    return s / 0x100000000;
  };
}

const WORDS = ['id', 'name', 'status', 'createdAt', 'amount', 'currency', 'customer', 'items', 'lines', 'tax', 'rate', 'note', 'on', 'yes', 'null', 'total', 'shipping', 'address', 'city', 'zip', 'country', 'email', 'phone'];
const TEXTS = ['Plain text', 'on', '2026-09-27', 'Line one\nLine two\n', 'Ends without newline\nsecond', 'keep\n\n', 'with: colon', '#hash', ' leading', 'trailing ', '1e3', 'yes', 'A long description that goes on and on without any newline at all so that no wrapping may happen'];

export function schemaValue(r: () => number, depth = 0): Record<string, unknown> {
  const pick = <T>(a: T[]) => a[Math.floor(r() * a.length)]!;
  const kind = depth > 2 ? pick(['string', 'integer', 'enum']) : pick(['object', 'object', 'array', 'string', 'integer', 'enum', 'oneOf', 'nullable']);
  switch (kind) {
    case 'object': {
      const props: Record<string, unknown> = {};
      const n = 1 + Math.floor(r() * 5);
      for (let i = 0; i < n; i++) props[pick(WORDS) + (i ? String(i) : '')] = schemaValue(r, depth + 1);
      const keys = Object.keys(props);
      return { 'x-internal': r() < 0.2 ? true : undefined, properties: props, required: keys.filter(() => r() < 0.5).reverse(), type: 'object', description: pick(TEXTS), additionalProperties: r() < 0.3 ? false : undefined };
    }
    case 'array': return { items: schemaValue(r, depth + 1), maxItems: 50, type: 'array', minItems: 0 };
    case 'string': return { maxLength: 40, format: pick(['uuid', 'email', 'date-time', undefined]), type: 'string', examples: [pick(TEXTS)] };
    case 'integer': return { maximum: 100, minimum: 1, type: 'integer', default: 1 };
    case 'enum': return { enum: ['zeta', 'alpha', 'on', 'null', 'mid'], type: 'string' };
    case 'oneOf': return { oneOf: [schemaValue(r, depth + 1), schemaValue(r, depth + 1)], description: pick(TEXTS) };
    default: return { type: ['null', 'string'], const: undefined, title: pick(TEXTS) };
  }
}

/** Remove undefined members (JSON compatibility). */
export function clean<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

export function operationValue(r: () => number, i: number, nParams = 4, nResponses = 3): Record<string, unknown> {
  const params = [];
  const ins = ['header', 'cookie', 'query', 'path'];
  for (let p = 0; p < nParams; p++) params.push({ schema: schemaValue(r, 3), in: ins[p % 4], name: `p${(p * 7919) % 97}`, required: p % 4 === 3 ? true : undefined, description: TEXTS[p % TEXTS.length] });
  const responses: Record<string, unknown> = {};
  const statuses = ['default', '404', '200', '4XX', '201', '500'];
  for (let s = 0; s < nResponses; s++) responses[statuses[s % statuses.length]!] = { content: { 'application/json': { schema: { $ref: `./schemas/Op${i}Response${s}.yaml` } } }, description: TEXTS[s % TEXTS.length] };
  return clean({ responses, parameters: params, tags: ['zeta', 'alpha'], summary: `Operation ${i}`, 'x-apispectree-route': `GET /api/v1/things${i}/{p${i}}` });
}
