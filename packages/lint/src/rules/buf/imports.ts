// buf lint import rules (bufbuild/buf v1.75.0, Apache-2.0): IMPORT_USED, IMPORT_NO_PUBLIC, IMPORT_NO_WEAK and
// STABLE_PACKAGE_NO_IMPORT_UNSTABLE. Results point at the import statement (`files/<path>/imports/<i>`).

import type { Position } from "../../core/index.ts"
import type { Locate } from "./files.ts"
import type { ProtoFile } from "./model.ts"
import type { FileReport } from "./packages.ts"
import { ANNOTATIONS, liftedPath, referencesByFile } from "./references.ts"
import type { FileReferences, LiftedElement, LiftedKeyword } from "./references.ts"
import { bufFunction, ownFileList, quote, report } from "./rule.ts"
import type { RuleScope } from "./rule.ts"
import { packageVersion } from "./version.ts"

/** Extensions of protoapi's bundled files that ProtoAPI lifts or keeps without their definition. */
const KNOWN_EXTENSIONS: Readonly<Record<string, string>> = {
  "google.api.http": "google/api/annotations.proto",
  "google.api.field_behavior": "google/api/field_behavior.proto",
  "google.api.field_info": "google/api/field_info.proto",
  "google.api.resource": "google/api/resource.proto",
  "google.api.resource_reference": "google/api/resource.proto",
  "google.api.resource_definition": "google/api/resource.proto",
  "google.api.method_signature": "google/api/client.proto",
  "google.api.default_host": "google/api/client.proto",
  "google.api.oauth_scopes": "google/api/client.proto",
  "google.api.api_version": "google/api/client.proto",
  "google.api.routing": "google/api/routing.proto",
  "google.longrunning.operation_info": "google/longrunning/operations.proto",
  "buf.validate.field": "buf/validate/validate.proto",
  "buf.validate.message": "buf/validate/validate.proto",
  "buf.validate.oneof": "buf/validate/validate.proto",
  "buf.validate.predefined": "buf/validate/validate.proto",
  "validate.rules": "validate/validate.proto",
  "validate.required": "validate/validate.proto",
  "validate.disabled": "validate/validate.proto",
  "validate.ignored": "validate/validate.proto",
  "pb.go": "google/protobuf/go_features.proto",
  "pb.java": "google/protobuf/java_features.proto",
  "pb.cpp": "google/protobuf/cpp_features.proto",
}

const FIELD_BEHAVIOR = "google/api/field_behavior.proto"
const FIELD_INFO = "google/api/field_info.proto"
const VALIDATE = ["buf/validate/validate.proto", "validate/validate.proto"]
/** grpc-gateway's options: also lifted from a message option onto its fields, outside the field's own span. */
const OPENAPIV2 = "protoc-gen-openapiv2/options/annotations.proto"

/** The keywords `google.api.field_behavior` values lift into (REQUIRED, OPTIONAL, OUTPUT_ONLY, INPUT_ONLY, IMMUTABLE). */
const BEHAVIOR_KEYWORDS: ReadonlySet<string> = new Set(["required", "readOnly", "writeOnly", "immutable"])

/** The files whose options lift keywords (besides grpc-gateway's, see OPENAPIV2). */
const LIFTING_FILES: ReadonlySet<string> = new Set([FIELD_BEHAVIOR, FIELD_INFO, ...VALIDATE])

/** The files whose options can lift into `keyword` (`google.api.field_info` lifts its `format` only). */
const liftingFiles = (keyword: string): readonly string[] => {
  if (BEHAVIOR_KEYWORDS.has(keyword)) return [FIELD_BEHAVIOR, ...VALIDATE]
  return keyword === "format" ? [FIELD_INFO, ...VALIDATE] : VALIDATE
}

/** Packages of bundled files whose package is not their directory. */
const PATH_PACKAGES: Readonly<Record<string, string>> = {
  "google/protobuf/go_features.proto": "pb",
  "google/protobuf/java_features.proto": "pb",
  "google/protobuf/cpp_features.proto": "pb",
  "protoc-gen-openapiv2/options/annotations.proto": "grpc.gateway.protoc_gen_openapiv2.options",
  "protoc-gen-openapiv2/options/openapiv2.proto": "grpc.gateway.protoc_gen_openapiv2.options",
}

const DESCRIPTOR = "google/protobuf/descriptor.proto"
const DESCRIPTOR_TYPE = /^google\.protobuf\.(?:[A-Za-z]+Options|FeatureSet|FeatureSetDefaults|Uninterpreted\w*)$/

/** What IMPORT_USED reads of the whole document. */
export interface ImportContext {
  /** Fully qualified name of every message, enum and extension → its file. */
  readonly declaredIn: ReadonlyMap<string, string>
  /** Every file by import path. */
  readonly byName: ReadonlyMap<string, ProtoFile>
}

const definingFile = (context: ImportContext, name: string): string | undefined =>
  context.declaredIn.get(name) ?? KNOWN_EXTENSIONS[name] ?? (DESCRIPTOR_TYPE.test(name) ? DESCRIPTOR : undefined)

/** Whether `file` imports `target` through a chain of public imports. */
const publiclyImports = (context: ImportContext, file: string, target: string, seen: Set<string>): boolean => {
  const entry = context.byName.get(file)
  if (entry === undefined || seen.has(file)) return false
  seen.add(file)
  return entry.imports.some(
    (path) => entry.flags[path] === "public" && (path === target || publiclyImports(context, path, target, seen)),
  )
}

const packageOfImport = (context: ImportContext, path: string): string =>
  context.byName.get(path)?.package ??
  PATH_PACKAGES[path] ??
  path.slice(0, Math.max(0, path.lastIndexOf("/"))).replaceAll("/", ".")

/** The imports of `file` that one referenced name uses (buf's `markUsed`, with fallbacks for unknown names). */
const importsUsedBy = (context: ImportContext, file: ProtoFile, name: string): string[] => {
  if (name === ANNOTATIONS) return file.imports.filter((path) => path === OPENAPIV2)
  const target = definingFile(context, name)
  if (target === undefined)
    return file.imports.filter((path) => {
      const pkg = packageOfImport(context, path)
      return pkg !== "" && name.startsWith(`${pkg}.`)
    })
  if (file.imports.includes(target)) return [target]
  const via = file.imports.find((path) => publiclyImports(context, path, target, new Set()))
  return via === undefined ? [] : [via]
}

const before = (a: Position, b: Position): boolean =>
  a.line < b.line || (a.line === b.line && a.character < b.character)

type FromOption = (lifted: LiftedKeyword) => boolean

/**
 * A keyword lifted from a comment is located before its element (the comment), one lifted from an option inside it;
 * without locations (a descriptor set without source info, no document) every keyword counts as an option's.
 */
export const fromOptionOf = (locate: Locate | undefined): FromOption => {
  if (locate === undefined) return () => true
  const starts = new Map<LiftedElement, Position | undefined>()
  const elementStart = (element: LiftedElement): Position | undefined => {
    if (!starts.has(element)) starts.set(element, locate(element.path)?.start)
    return starts.get(element)
  }
  return (lifted) => {
    const element = elementStart(lifted.element)
    const keyword = element === undefined ? undefined : locate(liftedPath(lifted))
    return keyword === undefined || element === undefined || !before(keyword.start, element)
  }
}

/** Whether an option of `path` lifted one of the keywords. */
const liftsInto = (path: string, lifted: readonly LiftedKeyword[], fromOption: FromOption): boolean =>
  LIFTING_FILES.has(path) && lifted.some((item) => liftingFiles(item.keyword).includes(path) && fromOption(item))

/** What IMPORT_USED's check reads: the document, the references per file and where keywords are written. */
export interface ImportUsedInput {
  readonly context: ImportContext
  /** The linted files, in document order. */
  readonly own: readonly ProtoFile[]
  readonly references: (file: string) => FileReferences
  readonly locate: Locate | undefined
}

/** IMPORT_USED's check. */
export const importUsed = (input: ImportUsedInput, emit: FileReport): void => {
  const fromOption = fromOptionOf(input.locate)
  for (const file of input.own) {
    if (file.imports.length === 0) continue
    const { names, lifted } = input.references(file.name)
    const used = new Set<string>()
    for (const name of names) for (const path of importsUsedBy(input.context, file, name)) used.add(path)
    file.imports.forEach((path, i) => {
      if (used.has(path) || file.flags[path] === "public" || liftsInto(path, lifted, fromOption)) return
      emit(file, [...file.path, "imports", i], `Import ${quote(path)} is unused.`)
    })
  }
}

/** Where a module's paths are written, through the document view (undefined without one). */
const locatorOf = (scope: RuleScope): Locate | undefined => {
  const view = scope.document
  return view === undefined ? undefined : (path) => view.getRangeForJsonPath([...scope.prefix, ...path], false)
}

/** IMPORT_USED */
export const bufImportUsed = bufFunction("bufImportUsed", (scope) => {
  const context: ImportContext = {
    declaredIn: scope.index.declaredIn,
    byName: new Map(scope.index.files.map((file) => [file.name, file])),
  }
  importUsed(
    {
      context,
      own: ownFileList(scope),
      references: referencesByFile(scope.index, scope.own),
      locate: locatorOf(scope),
    },
    (_file, path, message) => report(scope, path, message),
  )
})

/** IMPORT_NO_PUBLIC's check of a file. */
export const importNoPublic = (file: ProtoFile, emit: FileReport): void => {
  file.imports.forEach((path, i) => {
    if (file.flags[path] === "public")
      emit(file, [...file.path, "imports", i], `Import ${quote(path)} must not be public.`)
  })
}

/** IMPORT_NO_PUBLIC */
export const bufImportNoPublic = bufFunction("bufImportNoPublic", (scope) => {
  for (const file of ownFileList(scope)) importNoPublic(file, (_file, path, message) => report(scope, path, message))
})

/** IMPORT_NO_WEAK: deprecated in buf, its check does nothing. */
export const bufImportNoWeak = bufFunction("bufImportNoWeak", () => undefined)

/** STABLE_PACKAGE_NO_IMPORT_UNSTABLE's check over the linted files, in document order. */
export const stablePackageNoImportUnstable = (files: readonly ProtoFile[], emit: FileReport): void => {
  const own = new Map(files.map((file) => [file.name, file]))
  for (const file of own.values()) {
    if (packageVersion(file.package) !== "stable") continue
    file.imports.forEach((path, i) => {
      const imported = own.get(path)
      const level = imported === undefined ? undefined : packageVersion(imported.package)
      if (imported === undefined || level === undefined || level === "stable") return
      emit(
        file,
        [...file.path, "imports", i],
        `This file is in stable package ${quote(file.package)}, so it should not depend on ${quote(path)} from unstable package ${quote(imported.package)}.`,
      )
    })
  }
}

/** STABLE_PACKAGE_NO_IMPORT_UNSTABLE (imports of linted files only, as buf) */
export const bufStablePackageNoImportUnstable = bufFunction("bufStablePackageNoImportUnstable", (scope) =>
  stablePackageNoImportUnstable(ownFileList(scope), (_file, path, message) => report(scope, path, message)),
)
