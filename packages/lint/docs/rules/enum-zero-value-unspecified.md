# enum-zero-value-unspecified

The first value of every enum is its UNSPECIFIED value with number zero.

| | |
| --- | --- |
| Category | design |
| API types | protobuf |
| Versions | `protoapi` |
| Presets | `aspec:recommended`, `aspec:all` |
| Default severity | warn |

## Options

| Option | Type | Default | Values | What it changes |
| --- | --- | --- | --- | --- |
| `suffix` | string | `"UNSPECIFIED"` | any | The suffix of the first value after the enum prefix |

## Examples

### Reported (protobuf)

```protobuf
syntax = "proto3";

package pets.v1;

enum PetKind {
  PET_KIND_DOG = 0;
  PET_KIND_CAT = 1;
}
```

Messages:

- First value of enum "PetKind" is not "PET_KIND_UNSPECIFIED" with number 0

### Passes (protobuf)

```protobuf
syntax = "proto3";

package pets.v1;

enum PetKind {
  PET_KIND_UNSPECIFIED = 0;
  PET_KIND_DOG = 1;
}
```

### Passes (protobuf)

With the options `{"suffix":"UNKNOWN"}`:

```protobuf
syntax = "proto3";

package pets.v1;

enum PetKind {
  PET_KIND_UNKNOWN = 0;
  PET_KIND_DOG = 1;
}
```

