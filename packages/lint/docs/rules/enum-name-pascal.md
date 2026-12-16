# enum-name-pascal

Enum names are PascalCase.

| | |
| --- | --- |
| Category | naming |
| API types | protobuf |
| Versions | `protoapi` |
| Presets | `aspec:recommended`, `aspec:all` |
| Default severity | warn |

## Options

None.

## Examples

### Reported (protobuf)

```protobuf
syntax = "proto3";

package pets.v1;

enum pet_kind {
  PET_KIND_UNSPECIFIED = 0;
}
```

Messages:

- Enum "pet_kind" is not PascalCase

### Passes (protobuf)

```protobuf
syntax = "proto3";

package pets.v1;

enum PetKind {
  PET_KIND_UNSPECIFIED = 0;
}
```

