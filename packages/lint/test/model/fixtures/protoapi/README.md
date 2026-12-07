# ProtoAPI fixture

`shop.protoapi.json` is built from `shop.proto` (written for these tests) with protoapi 0.1.0: `buildFromProto({ "shop/v1/shop.proto": text }, { imports: "referenced" })`, pretty-printed with two spaces and a final newline. `test/protoapi.corpus.test.ts` rebuilds it when protoapi is installed in the workspace and checks that it is unchanged.
