# import-used

Every import of a file is used by it.

| | |
| --- | --- |
| Category | design |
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

import "google/protobuf/timestamp.proto";

message Pet {
  string name = 1;
}
```

Messages:

- Import "google/protobuf/timestamp.proto" is not used

### Passes (protobuf)

```protobuf
syntax = "proto3";

package pets.v1;

import "google/protobuf/timestamp.proto";

message Pet {
  google.protobuf.Timestamp born = 1;
}
```

