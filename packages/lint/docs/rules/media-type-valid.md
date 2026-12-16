# media-type-valid

Every media type the document names is a valid media type or range.

| | |
| --- | --- |
| Category | spec |
| API types | OpenAPI |
| Versions | `oas2`, `oas3_0`, `oas3_1`, `oas3_2` |
| Presets | `aspec:spec`, `aspec:recommended`, `aspec:all` |
| Default severity | error |

## Options

None.

## Examples

### Reported (OpenAPI)

```yaml
openapi: 3.1.0
info: { title: t, version: '1' }
paths:
  /pets:
    get:
      responses: { '200': { description: ok, content: { json: {} } } }
```

Messages:

- Media type "json" is not valid

### Passes (OpenAPI)

```yaml
openapi: 3.1.0
info: { title: t, version: '1' }
paths:
  /pets:
    get:
      responses: { '200': { description: ok, content: { 'application/json; charset=utf-8': {}, 'image/*': {} } } }
```

