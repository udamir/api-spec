# path-segment-casing

Every literal segment of a path is in one case style.

| | |
| --- | --- |
| Category | naming |
| API types | OpenAPI |
| Versions | `oas2`, `oas3_0`, `oas3_1`, `oas3_2` |
| Presets | `aspec:all` |
| Default severity | warn |

## Options

| Option | Type | Default | Values | What it changes |
| --- | --- | --- | --- | --- |
| `casing` | string | `"kebab"` | `flat`, `camel`, `pascal`, `kebab`, `snake`, `upper-kebab`, `upper-snake` | The case style of path segments |

## Examples

### Reported (OpenAPI)

```yaml
openapi: 3.1.0
info: { title: t, version: '1' }
paths:
  /petStore/{id}: {}
```

Messages:

- Path segment "petStore" is not kebab-case

### Passes (OpenAPI)

```yaml
openapi: 3.1.0
info: { title: t, version: '1' }
paths:
  /pet-store/{id}: {}
```

### Passes (OpenAPI)

With the options `{"casing":"camel"}`:

```yaml
openapi: 3.1.0
info: { title: t, version: '1' }
paths:
  /petStore: {}
```

