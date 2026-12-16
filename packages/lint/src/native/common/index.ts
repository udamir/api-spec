// The native catalog's rules shared by OpenAPI and AsyncAPI (info, tags, servers, security schemes, references,
// Markdown): every rule of this folder, listed here for the registry.

import type { NativeRuleSpec } from "../catalog/types.ts"
import { infoContact } from "./info/contact.ts"
import { infoDescription } from "./info/description.ts"
import { infoLicense } from "./info/license.ts"
import { markdownSafe } from "./markdown/safe.ts"
import { componentUsed } from "./refs/component-used.ts"
import { refResolvable } from "./refs/ref-resolvable.ts"
import { securitySchemeDeclared } from "./security/scheme-declared.ts"
import { serverVariableDeclared } from "./servers/variable-declared.ts"
import { serverVariableDefaultAllowed } from "./servers/variable-default-allowed.ts"
import { serverVariableEnumNonEmpty } from "./servers/variable-enum-non-empty.ts"
import { serverVariableUsed } from "./servers/variable-used.ts"
import { tagDescription } from "./tags/description.ts"
import { tagNameUnique } from "./tags/name-unique.ts"

export const RULES: readonly NativeRuleSpec[] = [
  infoContact,
  infoDescription,
  infoLicense,
  tagNameUnique,
  tagDescription,
  serverVariableDeclared,
  serverVariableUsed,
  serverVariableDefaultAllowed,
  serverVariableEnumNonEmpty,
  securitySchemeDeclared,
  refResolvable,
  componentUsed,
  markdownSafe,
]
