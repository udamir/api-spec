# source-description-name-unique

Source description names are unique in the document.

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
sourceDescriptions: [{ name: api, url: a.yaml }, { name: api, url: b.yaml }]
workflows: [{ workflowId: buy, steps: [{ stepId: a, operationId: $sourceDescriptions.api.x }] }]
```

Messages:

- Source description name "api" is not unique

### Passes (Arazzo)

```yaml
arazzo: 1.0.1
info: { title: Pets, version: '1' }
sourceDescriptions: [{ name: pets, url: a.yaml }, { name: stores, url: b.yaml }]
workflows: [{ workflowId: buy, steps: [{ stepId: a, operationId: $sourceDescriptions.pets.x }] }]
```

