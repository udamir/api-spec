# markdown-safe

Descriptions hold no Markdown that runs script code once rendered.

| | |
| --- | --- |
| Category | security |
| API types | OpenAPI, AsyncAPI |
| Versions | `oas2`, `oas3_0`, `oas3_1`, `oas3_2`, `async2`, `async3` |
| Presets | `aspec:recommended`, `aspec:all` |
| Default severity | error |

## Options

None.

## Examples

### Reported (OpenAPI)

```yaml
openapi: 3.1.0
info:
  title: t
  version: '1'
  description: 'Pets <script>alert(1)</script>'
paths: {}
```

Messages:

- Description contains a "<script>" element, which renderers may execute

### Passes (OpenAPI)

```yaml
openapi: 3.1.0
info:
  title: t
  version: '1'
  description: 'Pets, see [docs](https://example.com)'
paths: {}
```

