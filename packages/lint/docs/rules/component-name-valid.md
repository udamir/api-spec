# component-name-valid

Every component name uses only letters, digits, dots, hyphens and underscores.

| | |
| --- | --- |
| Category | spec |
| API types | OpenAPI |
| Versions | `oas3_0`, `oas3_1`, `oas3_2` |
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
    'Pet Store': { type: object }
```

Messages:

- Component name "Pet Store" does not match "^[a-zA-Z0-9.\\-_]+$"

### Passes (OpenAPI)

```yaml
openapi: 3.1.0
info: { title: t, version: '1' }
paths: {}
components:
  schemas:
    'Pet.Store-v1_a': { type: object }
```

