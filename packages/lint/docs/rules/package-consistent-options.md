# package-consistent-options

The files of a package have the same language namespace options.

| | |
| --- | --- |
| Category | design |
| API types | protobuf |
| Versions | `protoapi` |
| Presets | `aspec:all` |
| Default severity | warn |

## Options

None.

## Examples

### Reported (protobuf)

```protobuf
syntax = "proto3";

package google.protobuf;

import "google/protobuf/duration.proto";
import "google/protobuf/timestamp.proto";

option java_package = "com.example.protobuf";
option java_multiple_files = true;
option objc_class_prefix = "GPB";
option csharp_namespace = "Google.Protobuf.WellKnownTypes";

message Span {
  Timestamp start = 1;
  Duration length = 2;
}
```

Messages:

- Option "java_package" differs between files of package "google.protobuf"

### Passes (protobuf)

```protobuf
syntax = "proto3";

package pets.v1;

option java_package = "com.example.pets.v1";
```

