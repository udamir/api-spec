// The security pack (`aspec:security`, vacuum's `vacuum:owasp`; roadmap C12, design 15 §15.9): native ports of
// the 33 pack rules by canonical id, the Spectral OWASP ruleset's checks with vacuum's differences as options. Each
// IR rule is its tree rule (design chapter 16).

import { adminSecurityUnique, readRestricted, writeRestricted } from "./operations.ts"
import { concerningUrlParameter, noCredentialsInUrl, noNumericIds } from "./parameters.ts"
import {
  defineCorsOrigin,
  defineErrorResponses401,
  defineErrorResponses500,
  defineErrorValidation,
  rateLimit,
  rateLimitResponses429,
  rateLimitRetryAfter,
} from "./responses.ts"
import {
  arrayLimit,
  constrainedAdditionalProperties,
  constrainedUnevaluatedProperties,
  integerFormat,
  integerLimit,
  noAdditionalProperties,
  noUnevaluatedProperties,
  stringLimit,
  stringRestricted,
} from "./schemas.ts"
import {
  authInsecureSchemes,
  authUrlsHttps,
  jwtBestPractices,
  noApiKeysInUrl,
  noHttpBasic,
  oauthNoImplicitFlow,
  oauthNoPasswordFlow,
  shortLivedAccessTokens,
} from "./schemes.ts"
import { inventoryAccess, inventoryEnvironment, noServerHttp } from "./servers.ts"
import type { NativeRuleImplementation } from "../types.ts"

export const securityRules: Readonly<Record<string, NativeRuleImplementation>> = {
  "no-numeric-ids": noNumericIds,
  "no-http-basic": noHttpBasic,
  "no-api-keys-in-url": noApiKeysInUrl,
  "no-credentials-in-url": noCredentialsInUrl,
  "auth-insecure-schemes": authInsecureSchemes,
  "jwt-best-practices": jwtBestPractices,
  "short-lived-access-tokens": shortLivedAccessTokens,
  "write-restricted": writeRestricted,
  "read-restricted": readRestricted,
  "no-additionalProperties": noAdditionalProperties,
  "constrained-additionalProperties": constrainedAdditionalProperties,
  "no-unevaluatedProperties": noUnevaluatedProperties,
  "constrained-unevaluatedProperties": constrainedUnevaluatedProperties,
  "rate-limit": rateLimit,
  "rate-limit-retry-after": rateLimitRetryAfter,
  "rate-limit-responses-429": rateLimitResponses429,
  "array-limit": arrayLimit,
  "string-limit": stringLimit,
  "string-restricted": stringRestricted,
  "integer-limit": integerLimit,
  "integer-format": integerFormat,
  "admin-security-unique": adminSecurityUnique,
  "concerning-url-parameter": concerningUrlParameter,
  "define-cors-origin": defineCorsOrigin,
  "no-server-http": noServerHttp,
  "define-error-validation": defineErrorValidation,
  "define-error-responses-401": defineErrorResponses401,
  "define-error-responses-500": defineErrorResponses500,
  "inventory-access": inventoryAccess,
  "inventory-environment": inventoryEnvironment,
  "oauth-no-password-flow": oauthNoPasswordFlow,
  "oauth-no-implicit-flow": oauthNoImplicitFlow,
  "auth-urls-https": authUrlsHttps,
}
