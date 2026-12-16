# schema-composition-satisfiable

The schemas an allOf combines can all hold for one value.

| | |
| --- | --- |
| Category | design |
| API types | OpenAPI, AsyncAPI |
| Versions | `oas2`, `oas3_0`, `oas3_1`, `oas3_2`, `async2`, `async3` |
| Presets | `aspec:all` |
| Default severity | warn |

## Options

None.

## Examples

### Reported (OpenAPI)

```yaml
openapi: 3.1.0
info: { title: t, version: '1' }
paths: {}
components:
  schemas:
    Pet: { allOf: [{ type: string }, { type: integer }] }
```

Messages:

- "allOf" combines schemas no value can satisfy: their types do not overlap

### Passes (OpenAPI)

```yaml
openapi: 3.1.0
info: { title: t, version: '1' }
paths: {}
components:
  schemas:
    Pet: { allOf: [{ type: number }, { type: integer, minimum: 1 }] }
```

