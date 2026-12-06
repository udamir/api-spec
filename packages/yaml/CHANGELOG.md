# Changelog

## 1.0.0-rc.1

First release of `@aspec/yaml`, the YAML parser of aspec lint. This is the release candidate of 1.0.0, published under the `next` dist-tag (`npm install @aspec/yaml@next`); 1.0.0 follows with the same code.

### Highlights

- **Spectral's and Redocly's reading of YAML, byte for byte.** `parse` gives the data, key order, locations and duplicate-key and key-type diagnostics of `@stoplight/yaml` 4.3.0 as Spectral 6.17.1 calls it, and `load` gives the syntax tree, positions and error messages of `@stoplight/yaml-ast-parser` 0.0.50, which Redocly CLI reads positions from. Checked equal on 12,055 files (public API descriptions, the test fixtures of Spectral, Redocly CLI, vacuum and other API tools, the YAML test suite), on 150,000 generated and mutated inputs and on written edge cases.
- **No depth limit.** No recursion on any input: documents nested 1,000,000 levels deep parse in linear time and memory, where yaml-ast-parser and Spectral overflow the stack at about 1,500 levels.
- **Fast.** On 49 YAML API descriptions (17.2 MB), `parse` takes 0.29 s and allocates 250 MB, where `@stoplight/yaml` 4.3.0 takes 0.44 s and 715 MB for the same data and yaml-ast-parser with the walk and locator aspec lint used before 0.39 s and 364 MB; js-yaml 4.3.2, which gives the data without positions, takes 0.27 s. A map of 100,000 keys takes 62 ms (`@stoplight/yaml`: more than 3 minutes).
- **Small and portable.** No runtime dependencies, no Node built-ins: it runs in browsers and workers.

### API

`parse(text)` returns a `YamlDocument` (`root`, `errors`, `data`, `diagnostics`, `hasRefs`, `size`, `depth`, `keys(value)`, `locate(path, closest)`, `locateKey(path, closest)`); `load(text)` returns `{ root, errors }`; `AliasCycleError`, `KIND` and the types `YamlDocument`, `YamlNode`, `YamlError`, `YamlDiagnostic`, `Span`, `Path`, `Loaded`. The API is frozen for 1.x: removing or changing a member needs a new major version.

```ts
import { parse } from "@aspec/yaml"

const doc = parse("a: &x {b: 1}\nc: *x\n")
doc.data // { a: { b: 1 }, c: { b: 1 } } (every `*x` shares one copy)
doc.locate(["a", "b"], false) // { start: 10, end: 11 }
```

### Known differences from yaml-ast-parser

- An escape whose hex digits run past the end of the text ends the scalar with an error, where yaml-ast-parser never returns.
- An alias that expands into itself throws `AliasCycleError` (a RangeError), where `@stoplight/yaml` overflows the stack.
- After an anchor named `__proto__`, an alias to an undefined name can resolve differently (see README).
