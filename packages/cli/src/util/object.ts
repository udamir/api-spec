/**
 * Building objects with optional members under `exactOptionalPropertyTypes`: `{ ...optional('file', file) }` adds the
 * member only when the value is defined, so no `undefined` member is ever written and no branch is needed at the call.
 */
export function optional<K extends string, V>(key: K, value: V | undefined): { readonly [P in K]?: V } {
  const out: { [P in K]?: V } = {};
  if (value !== undefined) out[key] = value;
  return out;
}
