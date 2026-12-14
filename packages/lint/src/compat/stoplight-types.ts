// The `@stoplight/types` facade: the enums custom functions use at run time (the package's other exports are types),
// taken from the package itself.

import {
  DiagnosticSeverity,
  HttpOperationSecurityDeclarationTypes,
  HttpParamStyles,
  NodeFormat,
  NodeType,
} from "@stoplight/types"

export { DiagnosticSeverity, HttpOperationSecurityDeclarationTypes, HttpParamStyles, NodeFormat, NodeType }

/** The members of `@stoplight/types` the facade provides. */
export const stoplightTypes = {
  DiagnosticSeverity,
  HttpParamStyles,
  HttpOperationSecurityDeclarationTypes,
  NodeType,
  NodeFormat,
}
