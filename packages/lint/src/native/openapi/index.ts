// The native catalog's OpenAPI 2.0 to 3.2 rules: every rule of this folder, listed here for the registry.

import type { NativeRuleSpec } from "../catalog/types.ts"
import { exampleMatchesSchema } from "./examples/matches-schema.ts"
import { exampleValueExclusive } from "./examples/value-exclusive.ts"
import { operationDescription } from "./operations/description.ts"
import { operationIdPresent } from "./operations/id-present.ts"
import { operationIdUnique } from "./operations/id-unique.ts"
import { operationIdUrlSafe } from "./operations/id-url-safe.ts"
import { operationResponseClientError } from "./operations/response-client-error.ts"
import { operationResponseSuccess } from "./operations/response-success.ts"
import { operationSummary } from "./operations/summary.ts"
import { operationTagDeclared } from "./operations/tag-declared.ts"
import { operationTagsPresent } from "./operations/tags-present.ts"
import { parameterBodySingle } from "./parameters/body-single.ts"
import { parameterDescription } from "./parameters/description.ts"
import { parameterFormConsumes } from "./parameters/form-consumes.ts"
import { parameterPathDeclared } from "./parameters/path-declared.ts"
import { parameterPathInTemplate } from "./parameters/path-in-template.ts"
import { parameterPathRequired } from "./parameters/path-required.ts"
import { parameterUnique } from "./parameters/unique.ts"
import { pathNoQuery } from "./paths/no-query.ts"
import { pathNoTrailingSlash } from "./paths/no-trailing-slash.ts"
import { pathSegmentCasing } from "./paths/segment-casing.ts"
import { pathTemplateAmbiguous } from "./paths/template-ambiguous.ts"
import { pathTemplateUnique } from "./paths/template-unique.ts"
import { refNoSiblings } from "./refs/no-siblings.ts"
import { securityScopeDeclared } from "./security/scope-declared.ts"
import { serverUrlNoTrailingSlash } from "./servers/url-no-trailing-slash.ts"
import { serverUrlNotExample } from "./servers/url-not-example.ts"
import { serverUrlPresent } from "./servers/url-present.ts"
import { componentNameValid } from "./structure/component-name-valid.ts"
import { documentStructure } from "./structure/document-structure.ts"
import { mediaTypeValid } from "./structure/media-type-valid.ts"
import { responseCodeValid } from "./structure/response-code-valid.ts"

export const RULES: readonly NativeRuleSpec[] = [
  documentStructure,
  componentNameValid,
  mediaTypeValid,
  responseCodeValid,
  refNoSiblings,
  operationIdPresent,
  operationIdUnique,
  operationIdUrlSafe,
  operationResponseSuccess,
  operationResponseClientError,
  operationTagsPresent,
  operationTagDeclared,
  operationSummary,
  operationDescription,
  parameterUnique,
  parameterPathDeclared,
  parameterPathInTemplate,
  parameterPathRequired,
  parameterDescription,
  parameterBodySingle,
  parameterFormConsumes,
  pathTemplateUnique,
  pathTemplateAmbiguous,
  pathNoTrailingSlash,
  pathNoQuery,
  pathSegmentCasing,
  serverUrlPresent,
  serverUrlNoTrailingSlash,
  serverUrlNotExample,
  securityScopeDeclared,
  exampleValueExclusive,
  exampleMatchesSchema,
]
