// The native catalog's security pack (OpenAPI and AsyncAPI): every rule of this folder, listed here for the registry.
// The pack runs only in its own preset; its rules are written from the specifications' security objects, the HTTP and
// OAuth RFCs and general API security practice.

import type { NativeRuleSpec } from "../catalog/types.ts"
import { adminScope } from "./operations/admin-scope.ts"
import { operationCovered } from "./operations/covered.ts"
import { requirementNotAnonymous } from "./operations/not-anonymous.ts"
import { noCredentialInUrl } from "./parameters/credential.ts"
import { idOpaque } from "./parameters/id-opaque.ts"
import { urlInput } from "./parameters/url-input.ts"
import { errorContent } from "./responses/error-content.ts"
import { forbiddenDeclared } from "./responses/forbidden.ts"
import { rateLimitDeclared } from "./responses/rate-limit.ts"
import { unauthorizedDeclared } from "./responses/unauthorized.ts"
import { arrayLimited } from "./schemas/array-limited.ts"
import { integerFormat } from "./schemas/integer-format.ts"
import { integerLimited } from "./schemas/integer-limited.ts"
import { objectClosed } from "./schemas/object-closed.ts"
import { stringConstrained } from "./schemas/string-constrained.ts"
import { stringLimited } from "./schemas/string-limited.ts"
import { schemeNoHttpBasic } from "./schemes/http-basic.ts"
import { schemeNoKeyInQuery } from "./schemes/key-in-query.ts"
import { oauthNoImplicit, oauthNoPassword } from "./schemes/oauth-flows.ts"
import { schemeUrlsHttps } from "./schemes/urls-https.ts"
import { serverProtocolSecure } from "./servers/protocol-secure.ts"
import { serverUrlHttps } from "./servers/url-https.ts"

export const RULES: readonly NativeRuleSpec[] = [
  operationCovered,
  requirementNotAnonymous,
  adminScope,
  schemeNoHttpBasic,
  schemeNoKeyInQuery,
  schemeUrlsHttps,
  oauthNoImplicit,
  oauthNoPassword,
  serverUrlHttps,
  serverProtocolSecure,
  unauthorizedDeclared,
  forbiddenDeclared,
  rateLimitDeclared,
  errorContent,
  stringLimited,
  stringConstrained,
  arrayLimited,
  integerLimited,
  integerFormat,
  objectClosed,
  noCredentialInUrl,
  idOpaque,
  urlInput,
]
