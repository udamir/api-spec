// buf lint rule table (bufcheckserver.go and bufcheckserverbuild.go of bufbuild/buf v1.75.0, Apache-2.0): every lint
// rule ID with its function, purpose, message formats (Go `fmt` verbs) and, per `buf.yaml` version, whether it is a
// default rule and its categories.

import type { RuleFunction } from "../../core/index.ts"
import {
  bufCommentEnum,
  bufCommentEnumValue,
  bufCommentField,
  bufCommentMessage,
  bufCommentOneof,
  bufCommentRpc,
  bufCommentService,
} from "./comments.ts"
import {
  bufFileLowerSnakeCase,
  bufPackageDefined,
  bufPackageDirectoryMatch,
  bufPackageLowerSnakeCase,
  bufPackageVersionSuffix,
  bufSyntaxSpecified,
} from "./files.ts"
import { bufImportNoPublic, bufImportNoWeak, bufImportUsed, bufStablePackageNoImportUnstable } from "./imports.ts"
import {
  bufEnumPascalCase,
  bufEnumValuePrefix,
  bufEnumValueUpperSnakeCase,
  bufEnumZeroValueSuffix,
  bufFieldLowerSnakeCase,
  bufFieldNoDescriptor,
  bufMessagePascalCase,
  bufOneofLowerSnakeCase,
  bufRpcPascalCase,
  bufServicePascalCase,
  bufServiceSuffix,
} from "./naming.ts"
import {
  bufDirectorySamePackage,
  bufPackageNoImportCycle,
  bufPackageSameCsharpNamespace,
  bufPackageSameDirectory,
  bufPackageSameGoPackage,
  bufPackageSameJavaMultipleFiles,
  bufPackageSameJavaPackage,
  bufPackageSamePhpNamespace,
  bufPackageSameRubyPackage,
  bufPackageSameSwiftPrefix,
} from "./packages.ts"
import {
  bufRpcNoClientStreaming,
  bufRpcNoServerStreaming,
  bufRpcRequestResponseUnique,
  bufRpcRequestStandardName,
  bufRpcResponseStandardName,
} from "./rpc.ts"
import { bufEnumFirstValueZero, bufEnumNoAllowAlias, bufFieldNotRequired } from "./structure.ts"

export type BufConfigVersion = "v1beta1" | "v1" | "v2"

/** A rule in one `buf.yaml` version: whether it is on by default and its categories. */
export interface BufRuleVersion {
  readonly default: boolean
  readonly categories: readonly string[]
}

export interface BufRuleSpec {
  readonly id: string
  /** null: not implemented (PROTOVALIDATE needs protovalidate's rule checks and a CEL compiler). */
  readonly function: RuleFunction | null
  readonly purpose: string
  /** buf's message formats (Go `fmt` verbs, `%q` is a Go-quoted string). */
  readonly messages: readonly string[]
  /** The rule in each config version; absent when that version does not have it. */
  readonly versions: Readonly<Partial<Record<BufConfigVersion, BufRuleVersion>>>
  readonly deprecated: boolean
}

type Versions = BufRuleSpec["versions"]

const on = (...categories: string[]): BufRuleVersion => ({ default: true, categories })
const off = (...categories: string[]): BufRuleVersion => ({ default: false, categories })

const MINIMAL = ["MINIMAL", "BASIC", "DEFAULT", "STANDARD"]
const BASIC = ["BASIC", "DEFAULT", "STANDARD"]
const STANDARD = ["DEFAULT", "STANDARD"]
const STYLE_BASIC = [...BASIC, "STYLE_BASIC", "STYLE_DEFAULT", "STYLE_STANDARD"]
const STYLE_DEFAULT = [...STANDARD, "STYLE_DEFAULT", "STYLE_STANDARD"]

const comment: Versions = { v1beta1: off("COMMENTS"), v1: off("COMMENTS"), v2: off("COMMENTS") }
const style: Versions = { v1beta1: on(...STYLE_BASIC), v1: on(...BASIC), v2: on(...BASIC) }
const styleDefault: Versions = { v1beta1: on(...STYLE_DEFAULT), v1: on(...STANDARD), v2: on(...STANDARD) }
const layout: Versions = { v1beta1: on(...MINIMAL, "FILE_LAYOUT"), v1: on(...MINIMAL), v2: on(...MINIMAL) }
const sensible: Versions = { v1beta1: on(...MINIMAL, "SENSIBLE"), v1: on(...BASIC), v2: on(...BASIC) }
const affinity: Versions = { v1beta1: on(...MINIMAL, "PACKAGE_AFFINITY"), v1: on(...BASIC), v2: on(...BASIC) }
const unary: Versions = { v1beta1: off("UNARY_RPC"), v1: off("UNARY_RPC"), v2: off("UNARY_RPC") }

// oxlint-disable-next-line eslint/max-params -- one table row: the five columns of a rule
const rule = (
  id: string,
  fn: RuleFunction | null,
  purpose: string,
  messages: readonly string[],
  versions: Versions,
): BufRuleSpec => ({ id, function: fn, purpose, messages, versions, deprecated: id === "IMPORT_NO_WEAK" })

const COMMENT_MESSAGE = "%s %q should have a non-empty comment for documentation."
const SAME_OPTION = [
  "Files in package %q have multiple values %q for option %q and all values must be equal.",
  "Files in package %q have both values %q and no value for option %q and all values must be equal.",
]

const sameOption = (id: string, fn: RuleFunction, option: string): BufRuleSpec =>
  rule(
    id,
    fn,
    `Checks that all files with a given package have the same value for the ${option} option.`,
    SAME_OPTION,
    affinity,
  )

const RULES: readonly BufRuleSpec[] = [
  rule("COMMENT_ENUM", bufCommentEnum, "Checks that enums have non-empty comments.", [COMMENT_MESSAGE], comment),
  rule(
    "COMMENT_ENUM_VALUE",
    bufCommentEnumValue,
    "Checks that enum values have non-empty comments.",
    [COMMENT_MESSAGE],
    comment,
  ),
  rule("COMMENT_FIELD", bufCommentField, "Checks that fields have non-empty comments.", [COMMENT_MESSAGE], comment),
  rule(
    "COMMENT_MESSAGE",
    bufCommentMessage,
    "Checks that messages have non-empty comments.",
    [COMMENT_MESSAGE],
    comment,
  ),
  rule("COMMENT_ONEOF", bufCommentOneof, "Checks that oneofs have non-empty comments.", [COMMENT_MESSAGE], comment),
  rule("COMMENT_RPC", bufCommentRpc, "Checks that RPCs have non-empty comments.", [COMMENT_MESSAGE], comment),
  rule(
    "COMMENT_SERVICE",
    bufCommentService,
    "Checks that services have non-empty comments.",
    [COMMENT_MESSAGE],
    comment,
  ),
  rule(
    "DIRECTORY_SAME_PACKAGE",
    bufDirectorySamePackage,
    "Checks that all files in a given directory are in the same package.",
    ["%s detected within directory %q."],
    layout,
  ),
  rule(
    "ENUM_FIRST_VALUE_ZERO",
    bufEnumFirstValueZero,
    "Checks that all first values of enums have a numeric value of 0.",
    ["First enum value %q should have a numeric value of 0"],
    { v1beta1: off("OTHER"), v1: on(...BASIC), v2: on(...BASIC) },
  ),
  rule(
    "ENUM_NO_ALLOW_ALIAS",
    bufEnumNoAllowAlias,
    "Checks that enums do not have the allow_alias option set.",
    ['Enum option "allow_alias" on enum %q must be false.'],
    sensible,
  ),
  rule(
    "ENUM_PASCAL_CASE",
    bufEnumPascalCase,
    "Checks that enums are PascalCase.",
    ["Enum name %q should be PascalCase, such as %q."],
    style,
  ),
  rule(
    "ENUM_VALUE_PREFIX",
    bufEnumValuePrefix,
    "Checks that enum values are prefixed with ENUM_NAME_UPPER_SNAKE_CASE.",
    ["Enum value name %q should be prefixed with %q."],
    styleDefault,
  ),
  rule(
    "ENUM_VALUE_UPPER_SNAKE_CASE",
    bufEnumValueUpperSnakeCase,
    "Checks that enum values are UPPER_SNAKE_CASE.",
    ["Enum value name %q should be UPPER_SNAKE_CASE, such as %q."],
    style,
  ),
  rule(
    "ENUM_ZERO_VALUE_SUFFIX",
    bufEnumZeroValueSuffix,
    'Checks that enum zero values have a consistent suffix (configurable, default suffix is "_UNSPECIFIED").',
    ["Enum zero value name %q should be suffixed with %q."],
    styleDefault,
  ),
  rule(
    "FIELD_LOWER_SNAKE_CASE",
    bufFieldLowerSnakeCase,
    "Checks that field names are lower_snake_case.",
    ["Field name %q should be lower_snake_case, such as %q."],
    style,
  ),
  rule(
    "FIELD_NO_DESCRIPTOR",
    bufFieldNoDescriptor,
    'Checks that field names are not any capitalization of "descriptor" with any number of prefix or suffix underscores.',
    ['Field name %q cannot be any capitalization of "descriptor" with any number of prefix or suffix underscores.'],
    { v1beta1: on(...MINIMAL, "SENSIBLE") },
  ),
  rule(
    "FIELD_NOT_REQUIRED",
    bufFieldNotRequired,
    "Checks that fields are not configured to be required.",
    ["Field named %q should not be required."],
    { v2: on(...BASIC) },
  ),
  rule(
    "FILE_LOWER_SNAKE_CASE",
    bufFileLowerSnakeCase,
    "Checks that filenames are lower_snake_case.",
    ['Filename %q should be lower_snake_case%s, such as "%s%s".'],
    styleDefault,
  ),
  rule(
    "IMPORT_NO_PUBLIC",
    bufImportNoPublic,
    "Checks that imports are not public.",
    ["Import %q must not be public."],
    sensible,
  ),
  rule("IMPORT_NO_WEAK", bufImportNoWeak, "Checks that imports are not weak.", [], {
    v1beta1: off(),
    v1: off(),
    v2: off(),
  }),
  rule("IMPORT_USED", bufImportUsed, "Checks that imports are used.", ["Import %q is unused."], {
    v1: on(...BASIC),
    v2: on(...BASIC),
  }),
  rule(
    "MESSAGE_PASCAL_CASE",
    bufMessagePascalCase,
    "Checks that messages are PascalCase.",
    ["Message name %q should be PascalCase, such as %q."],
    style,
  ),
  rule(
    "ONEOF_LOWER_SNAKE_CASE",
    bufOneofLowerSnakeCase,
    "Checks that oneof names are lower_snake_case.",
    ["Oneof name %q should be lower_snake_case, such as %q."],
    style,
  ),
  rule(
    "PACKAGE_DEFINED",
    bufPackageDefined,
    "Checks that all files have a package defined.",
    ["Files must have a package defined."],
    {
      v1beta1: on(...MINIMAL, "SENSIBLE"),
      v1: on(...MINIMAL),
      v2: on(...MINIMAL),
    },
  ),
  rule(
    "PACKAGE_DIRECTORY_MATCH",
    bufPackageDirectoryMatch,
    "Checks that all files are in a directory that matches their package name.",
    ['Files with package %q must be within a directory "%s" relative to root but were in directory "%s".'],
    layout,
  ),
  rule(
    "PACKAGE_LOWER_SNAKE_CASE",
    bufPackageLowerSnakeCase,
    "Checks that packages are lower_snake.case.",
    ["Package name %q should be lower_snake.case, such as %q."],
    style,
  ),
  rule(
    "PACKAGE_NO_IMPORT_CYCLE",
    bufPackageNoImportCycle,
    "Checks that packages do not have import cycles.",
    ["Package import cycle: %s"],
    { v1: off(), v2: on(...MINIMAL) },
  ),
  sameOption("PACKAGE_SAME_CSHARP_NAMESPACE", bufPackageSameCsharpNamespace, "csharp_namespace"),
  rule(
    "PACKAGE_SAME_DIRECTORY",
    bufPackageSameDirectory,
    "Checks that all files with a given package are in the same directory.",
    ["Multiple directories %q contain files with package %q."],
    layout,
  ),
  sameOption("PACKAGE_SAME_GO_PACKAGE", bufPackageSameGoPackage, "go_package"),
  sameOption("PACKAGE_SAME_JAVA_MULTIPLE_FILES", bufPackageSameJavaMultipleFiles, "java_multiple_files"),
  sameOption("PACKAGE_SAME_JAVA_PACKAGE", bufPackageSameJavaPackage, "java_package"),
  sameOption("PACKAGE_SAME_PHP_NAMESPACE", bufPackageSamePhpNamespace, "php_namespace"),
  sameOption("PACKAGE_SAME_RUBY_PACKAGE", bufPackageSameRubyPackage, "ruby_package"),
  sameOption("PACKAGE_SAME_SWIFT_PREFIX", bufPackageSameSwiftPrefix, "swift_prefix"),
  rule(
    "PACKAGE_VERSION_SUFFIX",
    bufPackageVersionSuffix,
    "Checks that the last component of all packages is a version of the form v\\d+, v\\d+test.*, v\\d+(alpha|beta)\\d+, or v\\d+p\\d+(alpha|beta)\\d+, where numbers are >=1.",
    ["Package name %q should be suffixed with a correctly formed version, such as %q."],
    styleDefault,
  ),
  rule("PROTOVALIDATE", null, "Checks that protovalidate rules are valid and all CEL expressions compile.", [], {
    v1: on(...STANDARD),
    v2: on(...STANDARD),
  }),
  rule(
    "RPC_NO_CLIENT_STREAMING",
    bufRpcNoClientStreaming,
    "Checks that RPCs are not client streaming.",
    ["RPC %q is client streaming."],
    unary,
  ),
  rule(
    "RPC_NO_SERVER_STREAMING",
    bufRpcNoServerStreaming,
    "Checks that RPCs are not server streaming.",
    ["RPC %q is server streaming."],
    unary,
  ),
  rule(
    "RPC_PASCAL_CASE",
    bufRpcPascalCase,
    "Checks that RPCs are PascalCase.",
    ["RPC name %q should be PascalCase, such as %q."],
    style,
  ),
  rule(
    "RPC_REQUEST_RESPONSE_UNIQUE",
    bufRpcRequestResponseUnique,
    "Checks that RPC request and response types are only used in one RPC (configurable).",
    [
      "RPC %q has the same type %q for the request and response.",
      "%q is used as the request or response type for multiple RPCs.",
      "%q is used as the request for multiple RPCs.",
      "%q is used as the response for multiple RPCs.",
    ],
    styleDefault,
  ),
  rule(
    "RPC_REQUEST_STANDARD_NAME",
    bufRpcRequestStandardName,
    "Checks that RPC request type names are RPCNameRequest or ServiceNameRPCNameRequest (configurable).",
    ["RPC request type %q should be named %q or %q."],
    styleDefault,
  ),
  rule(
    "RPC_RESPONSE_STANDARD_NAME",
    bufRpcResponseStandardName,
    "Checks that RPC response type names are RPCNameResponse or ServiceNameRPCNameResponse (configurable).",
    ["RPC response type %q should be named %q or %q."],
    styleDefault,
  ),
  rule(
    "SERVICE_PASCAL_CASE",
    bufServicePascalCase,
    "Checks that services are PascalCase.",
    ["Service name %q should be PascalCase, such as %q."],
    style,
  ),
  rule(
    "SERVICE_SUFFIX",
    bufServiceSuffix,
    'Checks that services have a consistent suffix (configurable, default suffix is "Service").',
    ["Service name %q should be suffixed with %q."],
    styleDefault,
  ),
  rule(
    "STABLE_PACKAGE_NO_IMPORT_UNSTABLE",
    bufStablePackageNoImportUnstable,
    "Checks that all files that have stable versioned packages do not import packages with unstable version packages.",
    ["This file is in stable package %q, so it should not depend on %q from unstable package %q."],
    { v2: off() },
  ),
  rule(
    "SYNTAX_SPECIFIED",
    bufSyntaxSpecified,
    "Checks that all files have a syntax specified.",
    ['Files must have a syntax explicitly specified. If no syntax is specified, the file defaults to "proto2".'],
    { v1: on(...BASIC), v2: on(...BASIC) },
  ),
]

/** Every buf lint rule by ID (47 IDs, in buf's order). */
export const BUF_LINT_RULES: Readonly<Record<string, BufRuleSpec>> = Object.fromEntries(
  RULES.map((spec) => [spec.id, spec]),
)

/** The categories of a config version: `DEFAULT` is the deprecated name of `STANDARD`. */
export const BUF_LINT_CATEGORIES: Readonly<Record<BufConfigVersion, readonly string[]>> = {
  v1beta1: [
    "MINIMAL",
    "BASIC",
    "DEFAULT",
    "STANDARD",
    "FILE_LAYOUT",
    "PACKAGE_AFFINITY",
    "SENSIBLE",
    "STYLE_BASIC",
    "STYLE_DEFAULT",
    "STYLE_STANDARD",
    "COMMENTS",
    "UNARY_RPC",
    "OTHER",
  ],
  v1: ["MINIMAL", "BASIC", "DEFAULT", "STANDARD", "COMMENTS", "UNARY_RPC"],
  v2: ["MINIMAL", "BASIC", "DEFAULT", "STANDARD", "COMMENTS", "UNARY_RPC"],
}
