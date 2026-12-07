// The buf lint file rules as `proto:File` visitors (stage T6), and the package rules, which compare files, as
// collectors of the files they visit (in document order) that check them after the walk.

import type { NodeView, RuleContext } from "../../../core/index.ts"
import {
  fileLowerSnakeCase,
  hasSyntax,
  packageDefined,
  packageDirectoryMatch,
  packageLowerSnakeCase,
  packageVersionSuffix,
  SYNTAX_MESSAGE,
  type FileCheck,
} from "../files.ts"
import { importNoPublic, stablePackageNoImportUnstable } from "../imports.ts"
import { toFile, type ProtoFile } from "../model.ts"
import {
  directorySamePackage,
  packageNoImportCycle,
  packageSameDirectory,
  sameOptionCheck,
  type FileReport,
  type FilesCheck,
} from "../packages.ts"
import { BufState, emit, lints, locator, objectOf, port, type BufPort } from "./support.ts"

const FILE: readonly string[] = ["proto:File"]

/** The file of the last `proto:File` node asked about (the rules of a node run one after another). */
const lastFile: { value: unknown; file: ProtoFile | undefined } = { value: undefined, file: undefined }

/** The file a `proto:File` node is, as the functions' index has it (read once for the rules that visit it). */
export const fileAt = (node: NodeView): ProtoFile => {
  if (lastFile.value !== node.value || lastFile.file === undefined) {
    lastFile.value = node.value
    lastFile.file = toFile([String(node.key), objectOf(node)])
  }
  return lastFile.file
}

/** A report of a file's result, unless the file is ignored. */
const reporter =
  (ctx: RuleContext<BufState>, ignore: readonly string[]): FileReport =>
  (file, at, message) =>
    emit(ctx, ignore, file.name, { message, at })

/** A rule running a check on every linted file. */
const filePort =
  (check: FileCheck): BufPort =>
  (ignore) =>
    port({
      kinds: FILE,
      visit(node, ctx: RuleContext<BufState>) {
        const file = fileAt(node)
        if (!lints(ctx.state, node, file.name)) return
        const result = check(file)
        if (result !== undefined) emit(ctx, ignore, file.name, { message: result.message, at: result.path })
      },
    })

export const PACKAGE_DEFINED = filePort(packageDefined)
export const PACKAGE_DIRECTORY_MATCH = filePort(packageDirectoryMatch)
export const PACKAGE_LOWER_SNAKE_CASE = filePort(packageLowerSnakeCase)
export const PACKAGE_VERSION_SUFFIX = filePort(packageVersionSuffix)
export const FILE_LOWER_SNAKE_CASE = filePort(fileLowerSnakeCase)

export const IMPORT_NO_PUBLIC: BufPort = (ignore) =>
  port({
    kinds: FILE,
    visit(node, ctx: RuleContext<BufState>) {
      const file = fileAt(node)
      if (lints(ctx.state, node, file.name)) importNoPublic(file, reporter(ctx, ignore))
    },
  })

/** IMPORT_NO_WEAK: deprecated in buf, its check does nothing (no targets). */
export const IMPORT_NO_WEAK: BufPort = () => port({ kinds: [] })

export const SYNTAX_SPECIFIED: BufPort = (ignore) =>
  port({
    kinds: FILE,
    visit(node, ctx: RuleContext<BufState>) {
      const file = fileAt(node)
      if (!lints(ctx.state, node, file.name)) return
      if (!hasSyntax(file, locator(ctx))) emit(ctx, ignore, file.name, { message: SYNTAX_MESSAGE })
    },
  })

/** The files of a run: every file, and the linted ones, in document order. */
export class FilesState extends BufState {
  readonly all: ProtoFile[] = []
  readonly own: ProtoFile[] = []
  readonly linted = new Set<ProtoFile>()

  /** Records the file of a `proto:File` node; returns it when it is linted. */
  add(node: NodeView): ProtoFile | undefined {
    const file = fileAt(node)
    this.all.push(file)
    if (!lints(this, node, file.name)) return undefined
    this.own.push(file)
    this.linted.add(file)
    return file
  }
}

/** A collector of the files that runs a check over the linted ones after the walk. */
const filesPort =
  (check: FilesCheck): BufPort =>
  (ignore) =>
    port({
      kinds: FILE,
      create: (options) => new FilesState(options),
      visit(node, ctx: RuleContext<FilesState>) {
        ctx.state.add(node)
      },
      finalize(ctx: RuleContext<FilesState>) {
        check(ctx.state.own, reporter(ctx, ignore))
      },
    })

export const DIRECTORY_SAME_PACKAGE = filesPort(directorySamePackage)
export const PACKAGE_SAME_DIRECTORY = filesPort(packageSameDirectory)
export const PACKAGE_SAME_CSHARP_NAMESPACE = filesPort(sameOptionCheck("csharp_namespace"))
export const PACKAGE_SAME_GO_PACKAGE = filesPort(sameOptionCheck("go_package"))
export const PACKAGE_SAME_JAVA_MULTIPLE_FILES = filesPort(sameOptionCheck("java_multiple_files"))
export const PACKAGE_SAME_JAVA_PACKAGE = filesPort(sameOptionCheck("java_package"))
export const PACKAGE_SAME_PHP_NAMESPACE = filesPort(sameOptionCheck("php_namespace"))
export const PACKAGE_SAME_RUBY_PACKAGE = filesPort(sameOptionCheck("ruby_package"))
export const PACKAGE_SAME_SWIFT_PREFIX = filesPort(sameOptionCheck("swift_prefix"))
export const STABLE_PACKAGE_NO_IMPORT_UNSTABLE = filesPort(stablePackageNoImportUnstable)

export const PACKAGE_NO_IMPORT_CYCLE: BufPort = (ignore) =>
  port({
    kinds: FILE,
    create: (options) => new FilesState(options),
    visit(node, ctx: RuleContext<FilesState>) {
      ctx.state.add(node)
    },
    finalize(ctx: RuleContext<FilesState>) {
      const { all, linted } = ctx.state
      packageNoImportCycle(all, (file) => linted.has(file), reporter(ctx, ignore))
    },
  })
