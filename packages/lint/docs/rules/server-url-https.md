# server-url-https

Server URLs use https.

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
| `allowLocal` | boolean | `false` | any | Servers on localhost, 127.0.0.1 or [::1] are not reported |

## Examples

### Reported (OpenAPI)

```yaml
openapi: 3.1.0
info: { title: t, version: '1' }
servers: [{ url: 'http://api.example.com/v1' }]
paths: {}
```

Messages:

- Server URL "http://api.example.com/v1" does not use https

### Passes (OpenAPI)

```yaml
openapi: 3.1.0
info: { title: t, version: '1' }
servers: [{ url: 'https://api.example.com/v1' }]
paths: {}
```

### Passes (OpenAPI)

With the options `{"allowLocal":true}`:

```yaml
openapi: 3.1.0
info: { title: t, version: '1' }
servers: [{ url: 'http://localhost:8080' }]
paths: {}
```

