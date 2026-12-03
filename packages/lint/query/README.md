# @fast-lint/query

Spectral's JSONPath dialect, matched for many expressions in one walk of a document, with the semantics of nimma 0.2.3 as Spectral 6.17.1 runs it (nimma with its jsonpath-plus fallback). Also Spectral's `then.field` targets and the expressions of its `#{{...}}` message templates. No eval, no code generation, no runtime dependency on nimma, jsonpath-plus, lodash or expr-eval.

## Exports

| Export | Signature | Semantics |
|---|---|---|
| `QueryPlan` | `new QueryPlan(expressions: readonly string[], options?: { jsonPathPlus?: boolean })` | Compiles the expressions once (throws `JsonPathSyntaxError` or `ExpressionSyntaxError` for an invalid one; validate with `validateJsonPath` first). `jsonPathPlus: true` evaluates every expression as jsonpath-plus does (used for `then.field`). |
| `QueryPlan#run` | `run(root: unknown, onMatch: MatchHandler, options?: RunOptions): RunStats` | Reports every match of every expression. `MatchHandler` is `(expression: number, path: JsonPath, value: unknown, replayed: boolean) => void`; `expression` is the index in the constructor's list. Each `path` is a fresh array that the engine never touches again. `RunOptions`: `circular` (do not descend into a node that is its own ancestor), `shared` (replay below shared subtrees, see below). `RunStats`: `{ visited, replayed }`. |
| `QueryPlan#expressions` | `readonly PathExpression[]` | The lowered expressions: dialect (`nimma` or `fallback`), steps, `^` count, `~`, fast-path and zone facts. |
| `QueryPlan#stateCount` | `number` | Automaton states built so far (built lazily). |
| `validateJsonPath` | `(expression: string) => string \| null` | `null` when the expression is valid in Spectral's dialect, else the reason. Valid means: nimma 0.2.3 compiles it, or it is jsonpath-plus syntax this package supports (see Fallback). Spectral itself only checks the leading `$` when it loads a ruleset and fails at lint time; this rejects at load time what would fail then. |
| `compileJsonPath` | `(expression: string, jsonPathPlus?: boolean) => PathExpression` | The parser and lowering behind `QueryPlan`, for callers that want the dialect or the steps of one expression. |
| `selectField` | `(value: unknown, field: string \| undefined) => FieldTarget[]` | Spectral's `getLintTargets`: on a non-object or without a field, the node itself; `@key`, each key (`{ path: [key], value: key }`); a field starting with `$`, the matches of the jsonpath-plus expression (paths as strings, as `lodash.topath` gives them); else the lodash path (`toFieldPath(field)`) and lodash's `get` value. When nothing matches, one target `{ path: [], value: undefined }`. Paths are relative to `value`. |
| `toFieldPath` | `(field: string) => string[]` | lodash's `toPath` for a string (`a.b[0]['c.d']` → `["a", "b", "0", "c.d"]`, with lodash's empty segments). |
| `compileTemplateExpression` | `(source: string) => ((vars: Readonly<Record<string, unknown>>) => unknown) \| null` | The expression of a `#{{...}}` placeholder (without the braces), as Spectral's message replacer evaluates it: `null` when it matches Spectral's blocklist (`constructor`, `process`, `require`, `global`, `mainModule`, `fs`, `child_process`) or does not parse; the caller then prints `""`. Spectral's rewriting is applied (`x.toUpperCase()` → `toUpperCase(x)`, every `+` → `,`, the whole in `concat(...)`), so the result is a string. `concat` and `toUpperCase` are built in; `print` and the values (`property`, `error`, `path`, `description`, `value`) come from `vars`. The returned function throws on an undefined variable, prototype access or a call of a non-function; the caller then prints `""`. |
| `JsonPathSyntaxError`, `ExpressionSyntaxError` | classes | Errors of the JSONPath and expression parsers. |
| types | `MatchHandler`, `RunOptions`, `RunStats`, `PathExpression`, `Step`, `SliceSpec`, `FilterProgram`, `FieldTarget`, `Dialect` | |

## How a plan runs

1. Fixed paths (only member steps, no deep step: nimma's `fixed` fast path, `$` included) are looked up directly and reported first, in expression order.
2. Expressions Spectral hands to jsonpath-plus (dialect `fallback`) are matched in a walk of their own over the whole document, as jsonpath-plus runs them before nimma's walk.
3. The other expressions are matched in one walk: pre-order, arrays by index, objects in `Object.keys` order, pruned where no expression can match below. At one node, matches are reported in expression order.

The expressions share a trie of steps; the trie positions active at a node form an interned state, and transitions on keys are cached (a lazy DFA). Filters and slices are evaluated per child (their outcome, a bit mask, selects the cached successor). Two pre-checks computed from a filter's syntax tree skip most evaluations: "can only hold for an object or array" and "a top-level `@property === 'x'`". One mutable scope object serves every filter evaluation.

A root that is not an object or array matches only the expression `$` (Spectral's runner does not call nimma then).

Spectral builds one nimma instance per tree (one for the givens of `resolved` rules, one for the others), and nimma's traversal zones depend on that set: build one plan per such group to get nimma's results.

## Shared-subtree replay

With `shared`, the first visit of a (shared node, automaton state) pair records the matches below the node; later visits replay them under their own path, with `replayed: true`, instead of walking the subtree again. Recordings nest (a match is stored once, in the innermost recording). Replay is off when any filter reads `@parent`, `@parentProperty` or `@path`; a recording is dropped when a match below reaches the shared node's key or above it (`^`, `~`), or when the cycle guard cut its walk. On the resolved corpus trees the replayed results equal nimma's, order included.

## Spectral parity

The corpus test compares every `given` of Spectral's `oas` and `asyncapi` rulesets (aliases expanded for each document's formats, grouped per tree as Spectral's runner groups them) with nimma on 79 real documents: 236,700 matches, identical paths (with segment types), values (by identity) and order. Also on Spectral's resolved trees, with and without replay, and on the `given` expressions of the OpenLint conformance suites. A randomized differential run over about 35,000 generated expressions found no difference for nimma-dialect expressions other than those listed below.

nimma 0.2.3 behaviour reproduced (much of it is nimma's own bugs, kept for parity):

- **Grammar.** nimma's PEG grammar: `.name` (letters, digits, `$`, `_`, `-`), `['quoted']` without escapes, `[0]` (a safe integer in brackets is a number; `.0` stays the string `"0"`), `*`, `[*]`, unions `[a,'b',0]` (no spaces), slices, `[(@.length-N)]`, filters `[?(...)]` with nimma's character set, the shorthands `@string()`, `@number()`, `@boolean()`, `@scalar()`, `@array()`, `@null()`, `@object()`, `@integer()`, trailing `~` and `^`, and `$..` alone (the root and every object or array). Custom shorthands (`@@name()`) are rejected: Spectral passes none, so nimma fails on them.
- **`.[` is a deep step**: `$.a.[b]` means `$.a..[b]` (nimma and jsonpath-plus both read it so).
- **Bail-out.** The shapes nimma refuses as unsafe (for example `$..a.b..c`, `$..*..a`, `$..a..b^`) and the syntax it does not parse go to jsonpath-plus (dialect `fallback`).
- **Modifiers**, read from the end: `~` resets the `^` count, so `$.a.b~^` is `$.a.b~` and `$.a.b^~` is the key of `a`. `^` above the root matches nothing.
- **`..*` compaction**: a deep wildcard that is not last makes the next step deep (`$..*.a` is `$..a`).
- **Member names** compare with keys as strings (`[0]` matches index 0 and key `"0"`), except a deep member step that is not last when an expression has several deep steps (nimma's `indexOf`: numbers match indexes only, strings keys only). Fixed paths read own members by string key and report the names as written.
- **Filters** follow jsep 1.6 as nimma configures it (`in` is `right.includes(left)`, `~=` tests a regular expression built from a literal, `void`, regular expression literals, precedences and associativity of jsep). Identifiers other than `@...`, `undefined` and `index` are rejected, as nimma rejects them. `@property` is the key (a number for array items); `@property.method()` converts it to a string for string methods. `@path` is `$['a'][0]`. `@parentProperty` is the parent's key. **`@parent` is the grandparent** of the node (nimma reads its history two entries back); jsonpath-plus expressions get the parent.
- **Misplaced filters**: nimma evaluates a filter on the node at its position only when it is last, in the inverted suffix (one deep step followed by fixed steps), or at an index above 0 before any deep step. Elsewhere (`$[?(@.a)].b`, `$..a[?(@.x)]..b`) it evaluates it on the matched node, and so does this package (`PathExpression.finals`).
- **Slices**: nimma selects index `i ≥ start` only when `i === start` or `i % step === start` (so `[3::2]` is `[3]`); with a negative value it clamps with the length of the value at the slice's iteration position (not always the parent array), and a first-step negative slice followed by more steps reads the matched node's parent. A deep slice, and a slice inside the inverted suffix that is not last, match nothing. jsonpath-plus expressions get the usual slices.
- **Traversal zones**: when no walked expression starts with a deep step, nimma walks only the key tree its zones describe (until arrays, `**` and the children of `*`) and visits those members in the tree's order, not the document's: `$['k','a']` reports `k` before `a`, and `$.*..y` matches nothing. Ported from nimma's zone builder and merge, compared with the zones nimma generates for 3,000 random expression sets.

## Known deviations

- **Errors instead of crashes.** A filter that throws in nimma (`@.x.y` where `@.x` is null, a call of a method that does not exist) makes Spectral's lint fail; here the filter is false for that node. Expressions on which nimma's generated code itself crashes (for example `pos is not defined` for `$.a[0].b[0][0]..[0]`) are matched normally.
- **Property reads in filters and fields** see own members, `length` and the indexes of strings and `constructor.name`; inherited members read as `undefined`, and only non-mutating built-in methods of strings, numbers, booleans, arrays and regular expressions can be called.
- **jsonpath-plus expressions** are matched with jsonpath-plus semantics where it is cheap (string paths, real `@parent`, usual slices, no `..*` compaction, no zones), but each node is reported once and in document order: jsonpath-plus reports a node once per way it matches (`$..*..d` three times) and children before grandchildren within `..`, and after `..` its `^` value can lag one level. Spectral deduplicates identical results, so the duplicates do not reach its output. jsonpath-plus syntax accepted beyond nimma's grammar: filters with any characters (backslashes, `?:`, `{}`), and dot names with other characters (`$.paths./pets.get`). Unions with spaces (`['a', 'b']`), which jsonpath-plus misreads (it matches nothing), are rejected by `validateJsonPath`, where Spectral loads the rule and it never fires.
- **Cross-expression order** differs from nimma's only for jsonpath-plus expressions (nimma reports each one's matches in a block) and for `$..` next to fixed paths.
- **Cycles**: nimma has no guard; `circular: true` stops at a node that is its own ancestor.
- **Message templates** support the part of expr-eval that Spectral's rewriting leaves reachable: names, numbers (including hex), strings with expr-eval's escapes, `true`, `false`, `E`, `PI`, members `.x` and `[i]`, calls, array literals, unary `-` and `not`, `^`, `*`, `/`, `%`, `-`, `||` (concatenation), `==` and `!=` (strict), `<`, `<=`, `>`, `>=`, `in`, `and`, `or`, `?:`. expr-eval's other built-in functions and operators (`sin`, `length x`, `!` factorial, `=`, `;`) make the expression null.
- **`then.field` paths with `..`** are in document order (jsonpath-plus lists children before grandchildren).

## Performance

`bench/compare.ts` times compile + query of the same expression groups against nimma (median of 7 runs, 3 for documents over 3 MB, after a warm-up) on the 79 corpus documents: on Spectral's parsed data nimma takes 1,629 ms and `QueryPlan` 938 ms (1.7x; query alone 891 ms); on plain copies of the same data (`--plain`, closer to fast-lint's adapters) nimma takes 2,066 ms and `QueryPlan` 719 ms (2.9x). Spectral's YAML data is slower to walk for both engines (its objects are not in fast-property mode). Run it with `node --expose-gc --conditions=source packages/query/bench/compare.ts [--plain] [name filter]`.

## Tests

- `src/*.test.ts`: the parsers, the filter VM (every operator and built-in), lowering, zones, slices, the automaton and walk (fixed paths, zones, fallback walk, misplaced filters, slices, cycles, replay), `selectField`, `toFieldPath`, `compileTemplateExpression`, `validateJsonPath`; 100% coverage on their own.
- `test/givens.corpus.test.ts`: nimma vs `QueryPlan` on the corpus (`FAST_LINT_CORPUS`; a subset by default, every document with `FAST_LINT_FULL=1`), raw and resolved trees.
- `test/conformance.corpus.test.ts`: the `given` expressions of the OpenLint conformance suites (`FAST_LINT_TEST_CORPUS`) on their documents. Expectations that need rule functions are left to the engine's tests.
- `test/zones.test.ts`: traversal zones against the zones nimma generates.
- `test/spectral-utils.test.ts`: `toFieldPath` and `selectField` against lodash and jsonpath-plus, `compileTemplateExpression` against expr-eval with Spectral's rewriting.
