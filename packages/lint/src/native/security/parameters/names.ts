// What a parameter's name says it carries: a credential, an identifier, a URL. Names are split into words at
// non-alphanumeric characters and case changes (`api_key`, `apiKey` and `X-API-Key` all have the words "api" and
// "key").

import { words } from "../../shared/naming/index.ts"

const wordsOf = (name: string): string[] => words(name).map((word) => word.toLowerCase())

/** Words that name a secret on their own. */
const SECRET_WORDS: ReadonlySet<string> = new Set([
  "apikey",
  "authorization",
  "credential",
  "credentials",
  "jwt",
  "passphrase",
  "passwd",
  "password",
  "pwd",
  "secret",
])

/** Two-word names of secrets: the first word, then the second. */
const SECRET_PAIRS: ReadonlySet<string> = new Set([
  "access token",
  "api key",
  "api token",
  "auth token",
  "bearer token",
  "id token",
  "private key",
  "refresh token",
  "session id",
  "session token",
])

/** Names that are a secret as a whole (`token`, `auth`), not as part of another name (`pageToken`). */
const SECRET_NAMES: ReadonlySet<string> = new Set(["auth", "session", "sessionid", "sid", "token"])

/** The name looks like one of a password, a key, a token or a session. */
export const looksLikeCredential = (name: string): boolean => {
  const list = wordsOf(name)
  if (list.some((word) => SECRET_WORDS.has(word))) return true
  const spaced = ` ${list.join(" ")} `
  if ([...SECRET_PAIRS].some((pair) => spaced.includes(` ${pair} `))) return true
  return SECRET_NAMES.has(list.join(""))
}

/** The name is an identifier: `id`, or ends with the word "id" (`petId`, `pet_id`, `PetID`). */
export const looksLikeIdentifier = (name: string): boolean => wordsOf(name).at(-1) === "id"

/** The name is a URL: ends with the word "url" or "uri" (`callbackUrl`, `redirect_uri`). */
export const looksLikeUrl = (name: string): boolean => {
  const last = wordsOf(name).at(-1)
  return last === "url" || last === "uri"
}
