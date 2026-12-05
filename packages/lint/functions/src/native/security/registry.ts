// The security pack (`aspec:security`, vacuum's `vacuum:owasp`; roadmap C12, design 15 §15.9): native ports of
// the 33 pack rules by canonical id, the Spectral OWASP ruleset's checks with vacuum's differences as options. Each
// rule carries its tree rule (design chapter 16, stage T1): the tree engine runs it, the model engine the v1 `check`.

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
import * as tree from "./tree/index.ts"
import { ported } from "./tree/support.ts"
import type { NativeRuleImplementation } from "../types.ts"

export const securityRules: Readonly<Record<string, NativeRuleImplementation>> = {
  "no-numeric-ids": ported(noNumericIds, tree.noNumericIds),
  "no-http-basic": ported(noHttpBasic, tree.noHttpBasic),
  "no-api-keys-in-url": ported(noApiKeysInUrl, tree.noApiKeysInUrl),
  "no-credentials-in-url": ported(noCredentialsInUrl, tree.noCredentialsInUrl),
  "auth-insecure-schemes": ported(authInsecureSchemes, tree.authInsecureSchemes),
  "jwt-best-practices": ported(jwtBestPractices, tree.jwtBestPractices),
  "short-lived-access-tokens": ported(shortLivedAccessTokens, tree.shortLivedAccessTokens),
  "write-restricted": ported(writeRestricted, tree.writeRestricted),
  "read-restricted": ported(readRestricted, tree.readRestricted),
  "no-additionalProperties": ported(noAdditionalProperties, tree.noAdditionalProperties),
  "constrained-additionalProperties": ported(constrainedAdditionalProperties, tree.constrainedAdditionalProperties),
  "no-unevaluatedProperties": ported(noUnevaluatedProperties, tree.noUnevaluatedProperties),
  "constrained-unevaluatedProperties": ported(constrainedUnevaluatedProperties, tree.constrainedUnevaluatedProperties),
  "rate-limit": ported(rateLimit, tree.rateLimit),
  "rate-limit-retry-after": ported(rateLimitRetryAfter, tree.rateLimitRetryAfter),
  "rate-limit-responses-429": ported(rateLimitResponses429, tree.rateLimitResponses429),
  "array-limit": ported(arrayLimit, tree.arrayLimit),
  "string-limit": ported(stringLimit, tree.stringLimit),
  "string-restricted": ported(stringRestricted, tree.stringRestricted),
  "integer-limit": ported(integerLimit, tree.integerLimit),
  "integer-format": ported(integerFormat, tree.integerFormat),
  "admin-security-unique": ported(adminSecurityUnique, tree.adminSecurityUnique),
  "concerning-url-parameter": ported(concerningUrlParameter, tree.concerningUrlParameter),
  "define-cors-origin": ported(defineCorsOrigin, tree.defineCorsOrigin),
  "no-server-http": ported(noServerHttp, tree.noServerHttp),
  "define-error-validation": ported(defineErrorValidation, tree.defineErrorValidation),
  "define-error-responses-401": ported(defineErrorResponses401, tree.defineErrorResponses401),
  "define-error-responses-500": ported(defineErrorResponses500, tree.defineErrorResponses500),
  "inventory-access": ported(inventoryAccess, tree.inventoryAccess),
  "inventory-environment": ported(inventoryEnvironment, tree.inventoryEnvironment),
  "oauth-no-password-flow": ported(oauthNoPasswordFlow, tree.oauthNoPasswordFlow),
  "oauth-no-implicit-flow": ported(oauthNoImplicitFlow, tree.oauthNoImplicitFlow),
  "auth-urls-https": ported(authUrlsHttps, tree.authUrlsHttps),
}
