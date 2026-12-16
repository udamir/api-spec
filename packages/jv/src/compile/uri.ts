// URI handling of schema ids and references: `normalizeId` drops a trailing `#` or `#/`, `resolveUri` resolves a
// reference against a base. Absolute bases use WHATWG URL resolution; an empty or relative base keeps the
// reference's own form.

const TRAILING_HASH = /#\/?$/

/** The id without a trailing `#` or `#/`. */
export const normalizeId = (id: string): string => id.replace(TRAILING_HASH, "")

const ABSOLUTE = /^[a-z][a-z0-9+.-]*:/i

const withoutFragment = (uri: string): string => {
  const hash = uri.indexOf("#")
  return hash < 0 ? uri : uri.slice(0, hash)
}

const relativeResolve = (base: string, ref: string): string => {
  if (ref === "") return withoutFragment(base)
  if (ref.startsWith("#")) return withoutFragment(base) + ref
  const dir = withoutFragment(base)
  const slash = dir.lastIndexOf("/")
  return slash < 0 ? ref : dir.slice(0, slash + 1) + ref
}

/** `ref` resolved against `base`, normalized (absolute bases by WHATWG URL, relative ones by path). */
export const resolveUri = (base: string, ref: string): string => {
  const id = normalizeId(ref)
  if (ABSOLUTE.test(id) || base === "") return absoluteForm(id)
  if (!ABSOLUTE.test(base)) return relativeResolve(base, id)
  try {
    return new URL(id, base).href
  } catch {
    return relativeResolve(base, id)
  }
}

const absoluteForm = (id: string): string => {
  if (!ABSOLUTE.test(id)) return id
  try {
    return new URL(id).href
  } catch {
    return id
  }
}

/** The resource part and the (still encoded) fragment of a URI. */
export const splitFragment = (uri: string): readonly [string, string] => {
  const hash = uri.indexOf("#")
  return hash < 0 ? [uri, ""] : [uri.slice(0, hash), uri.slice(hash + 1)]
}
