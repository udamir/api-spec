# ref-resolvable

Every reference names a value that exists.

| | |
| --- | --- |
| Category | refs |
| API types | OpenAPI, AsyncAPI |
| Versions | `oas2`, `oas3_0`, `oas3_1`, `oas3_2`, `async2`, `async3` |
| Presets | `aspec:spec`, `aspec:recommended`, `aspec:all` |
| Default severity | error |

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
    Pet: { $ref: '#/components/schemas/Animal' }
```

Messages:

- Reference "#/components/schemas/Animal" does not resolve

### Passes (OpenAPI)

```yaml
openapi: 3.1.0
info: { title: t, version: '1' }
paths: {}
components:
  schemas:
    Pet: { $ref: '#/components/schemas/Animal' }
    Animal: { type: object }
```

