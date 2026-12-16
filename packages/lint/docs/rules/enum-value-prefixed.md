# enum-value-prefixed

Enum values start with the enum name in UPPER_SNAKE_CASE.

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

enum PetKind {
  PET_KIND_UNSPECIFIED = 0;
  DOG = 1;
}
```

Messages:

- Enum value "DOG" is not prefixed with "PET_KIND_"

### Passes (protobuf)

```protobuf
syntax = "proto3";

package pets.v1;

enum PetKind {
  PET_KIND_UNSPECIFIED = 0;
  PET_KIND_DOG = 1;
}
```

