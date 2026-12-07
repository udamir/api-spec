# buf image fixtures

`image.json` and `image.binpb` are `buf build api -o image.json` and `buf build api -o image.binpb` (buf 1.75.0) of the workspace in `src/`, written for these tests (no third-party content): the `api` module imports `common`, so the image marks `money/v1/money.proto` as an import, and `api/shop/v1/pet.proto` carries `buf:lint:ignore` and `fast-lint:ignore` comments. Rebuild both after changing `src/`.
