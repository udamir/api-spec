// JSON Pointer helpers of @stoplight/json 3.21.7 as Spectral's functions use them: URI decoding that never throws
// (`decodePointer`) and `pointerToPath` with its errors.

const PERCENT_ENCODING_OCTET = /%[0-9a-f]+/gi

const safeDecode = (text: string): string => {
  try {
    return decodeURIComponent(text)
  } catch {
    return text
  }
}

/** URI-decodes a pointer (each `%xx` run separately when the whole fails), then `~1` → `/` and `~0` → `~`. */
export const decodePointer = (pointer: string): string => {
  let decoded: string
  try {
    decoded = decodeURIComponent(pointer)
  } catch {
    decoded = pointer.replace(PERCENT_ENCODING_OCTET, safeDecode)
  }
  return decoded.split("~1").join("/").split("~0").join("~")
}

/** The path of a `#`-fragment pointer; throws `URIError` for other text, as `decodeUriFragmentIdentifier` does. */
export const pointerToPath = (pointer: string): string[] => {
  if (!pointer.startsWith("#"))
    throw new URIError("Invalid JSON Pointer syntax; URI fragment identifiers must begin with a hash.")
  if (pointer.length === 1) return []
  if (pointer[1] !== "/") throw new URIError("Invalid JSON Pointer syntax.")
  return pointer.slice(2).split("/").map(decodePointer)
}
