// `package-consistent-options`: the files of one package agree on the file options that name the package in generated
// code (Java package and multiple files, Go package, C# namespace, Objective-C prefix, PHP namespaces, Ruby package,
// Swift prefix). Files of a package that disagree end up in different namespaces of the same language, splitting one
// package in two.
//
// Per package and option, the value each file has (a file without the option has none, which counts as a value) is
// compared with the package's prevailing value: the one most files have, the first file's in code-point order of the
// import paths on a tie. Every file with another value is reported, at its option or at the file when it has none.

import { codePointCompare, type JsonPath } from "../../../core/index.ts"
import { defineNativeRule } from "../../catalog/define.ts"
import { protoFiles, type ProtoFile } from "../model.ts"

/** The file options that place generated code in a language namespace. */
export const PACKAGE_OPTIONS: readonly string[] = [
  "csharp_namespace",
  "go_package",
  "java_multiple_files",
  "java_package",
  "objc_class_prefix",
  "php_metadata_namespace",
  "php_namespace",
  "ruby_package",
  "swift_prefix",
]

/** The value of an option as compared: JSON of the value, `""` for a file without it. */
const valueOf = (file: ProtoFile, option: string): string =>
  Object.hasOwn(file.options, option) ? JSON.stringify(file.options[option]) : ""

/** The value most files have; on a tie, the value of the first of them in the given order (`values` is not empty). */
const prevailing = (values: readonly string[]): string => {
  const count = (value: string): number => values.filter((item) => item === value).length
  return values.reduce((best, value) => (count(value) > count(best) ? value : best))
}

export const packageConsistentOptions = defineNativeRule({
  id: "package-consistent-options",
  category: "design",
  families: ["protoapi"],
  recommended: false,
  summary: "The files of a package have the same language namespace options",
  rule: {
    messages: { differs: 'Option "{option}" differs between files of package "{package}"' },
    kinds: ["proto:Document"],
    visit(node, ctx) {
      const byPackage = new Map<string, ProtoFile[]>()
      for (const file of protoFiles(node.value))
        if (file.package !== undefined) byPackage.set(file.package, [...(byPackage.get(file.package) ?? []), file])
      for (const [pkg, unsorted] of byPackage) {
        const files = unsorted.sort((a, b) => codePointCompare(a.path, b.path))
        for (const option of PACKAGE_OPTIONS) {
          const values = files.map((file) => valueOf(file, option))
          const expected = prevailing(values)
          for (const [index, file] of files.entries()) {
            if (values[index] === expected) continue
            const at: JsonPath = values[index] === "" ? ["files", file.path] : ["files", file.path, "options", option]
            ctx.report({ message: ctx.message("differs", { option, package: pkg }), at })
          }
        }
      }
    },
  },
  // An example is one file, so the invalid one joins the package of two bundled well-known type files, which agree
  // on "java_package"
  examples: [
    {
      kind: "invalid",
      document:
        'syntax = "proto3";\n\npackage google.protobuf;\n\nimport "google/protobuf/duration.proto";\nimport "google/protobuf/timestamp.proto";\n\noption java_package = "com.example.protobuf";\noption java_multiple_files = true;\noption objc_class_prefix = "GPB";\noption csharp_namespace = "Google.Protobuf.WellKnownTypes";\n\nmessage Span {\n  Timestamp start = 1;\n  Duration length = 2;\n}\n',
      messages: ['Option "java_package" differs between files of package "google.protobuf"'],
    },
    {
      kind: "valid",
      document: 'syntax = "proto3";\n\npackage pets.v1;\n\noption java_package = "com.example.pets.v1";\n',
    },
  ],
})
