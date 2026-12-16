# security-operation-covered

Every operation has a security requirement that names a scheme.

| | |
| --- | --- |
| Category | security |
| Pack | security |
| API types | OpenAPI |
| Versions | `oas2`, `oas3_0`, `oas3_1`, `oas3_2` |
| Presets | `aspec:security` |
| Default severity | error |

## Options

| Option | Type | Default | Values | What it changes |
| --- | --- | --- | --- | --- |
| `methods` | string | `"all"` | `all`, `writes` | Which operations need one: all, or only those whose method is not safe (RFC 9110 section 9.2.1) |

## Examples

### Reported (OpenAPI)

```yaml
openapi: 3.1.0
info: { title: t, version: '1' }
paths:
  /pets:
    get:
      responses: { '200': { description: ok } }
```

Messages:

- Operation "GET /pets" has no security requirement

### Passes (OpenAPI)

```yaml
openapi: 3.1.0
info: { title: t, version: '1' }
security: [{ bearer: [] }]
paths:
  /pets:
    get:
      responses: { '200': { description: ok } }
components:
  securitySchemes:
    bearer: { type: http, scheme: bearer }
```

### Passes (OpenAPI)

With the options `{"methods":"writes"}`:

```yaml
openapi: 3.1.0
info: { title: t, version: '1' }
paths:
  /pets:
    get:
      responses: { '200': { description: ok } }
```

