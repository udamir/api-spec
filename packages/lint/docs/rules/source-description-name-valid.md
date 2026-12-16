# source-description-name-valid

Source description names have only letters, digits, hyphens and underscores.

| | |
| --- | --- |
| Category | spec |
| API types | Arazzo |
| Versions | `arazzo1` |
| Presets | `aspec:spec`, `aspec:recommended`, `aspec:all` |
| Default severity | error |

## Options

None.

## Examples

### Reported (Arazzo)

```yaml
arazzo: 1.0.1
info: { title: Pets, version: '1' }
sourceDescriptions: [{ name: pet.store, url: a.yaml }]
workflows: [{ workflowId: buy, steps: [{ stepId: a, operationId: x }] }]
```

Messages:

- Source description name "pet.store" has characters other than letters, digits, "-" and "_"

### Passes (Arazzo)

```yaml
arazzo: 1.0.1
info: { title: Pets, version: '1' }
sourceDescriptions: [{ name: pet_store-v2, url: a.yaml }]
workflows: [{ workflowId: buy, steps: [{ stepId: a, operationId: x }] }]
```

