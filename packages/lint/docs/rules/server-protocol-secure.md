# server-protocol-secure

Servers use an encrypted protocol.

| | |
| --- | --- |
| Category | security |
| Pack | security |
| API types | AsyncAPI |
| Versions | `async2`, `async3` |
| Presets | `aspec:security` |
| Default severity | error |

## Options

| Option | Type | Default | Values | What it changes |
| --- | --- | --- | --- | --- |
| `allowLocal` | boolean | `false` | any | Servers on localhost, 127.0.0.1 or [::1] are not reported |

## Examples

### Reported (AsyncAPI)

```yaml
asyncapi: 3.0.0
info: { title: t, version: '1' }
servers:
  production: { host: 'broker.example.com:1883', protocol: mqtt }
```

Messages:

- Server "production" uses the unencrypted protocol "mqtt"

### Passes (AsyncAPI)

```yaml
asyncapi: 3.0.0
info: { title: t, version: '1' }
servers:
  production: { host: 'broker.example.com:8883', protocol: secure-mqtt }
```

### Passes (AsyncAPI)

With the options `{"allowLocal":true}`:

```yaml
asyncapi: 2.6.0
info: { title: t, version: '1' }
servers:
  local: { url: 'localhost:1883', protocol: mqtt }
channels: {}
```

