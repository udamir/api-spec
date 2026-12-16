import { describe, expect, it } from "vite-plus/test"
import {
  looksLikeCredential,
  looksLikeIdentifier,
  looksLikeUrl,
} from "../../../../src/native/security/parameters/names.ts"

describe("parameter names", () => {
  it("finds credentials by their words", () => {
    for (const name of [
      "password",
      "userPassword",
      "client_secret",
      "apiKey",
      "X-API-Key",
      "APIKEY",
      "access_token",
      "refreshToken",
      "token",
      "auth",
      "sid",
      "session_id",
      "JWT",
      "privateKey",
    ])
      expect(looksLikeCredential(name), name).toBe(true)
    for (const name of ["pageToken", "nextToken", "tokenType", "author", "key", "session_name", "", "-"])
      expect(looksLikeCredential(name), name).toBe(false)
  })

  it("finds identifiers by their last word", () => {
    for (const name of ["id", "petId", "pet_id", "PetID", "order-id"])
      expect(looksLikeIdentifier(name), name).toBe(true)
    for (const name of ["identity", "idea", "uuid", "ids", ""]) expect(looksLikeIdentifier(name), name).toBe(false)
  })

  it("finds URLs by their last word", () => {
    for (const name of ["url", "callbackUrl", "redirect_uri", "WEBHOOK_URL"])
      expect(looksLikeUrl(name), name).toBe(true)
    for (const name of ["urlPrefix", "curl", "", "uris"]) expect(looksLikeUrl(name), name).toBe(false)
  })
})
