# Licence notice

The fixtures in this folder are converted from the lint tests of buf (https://github.com/bufbuild/buf), v1.75.0 (commit 1a3a05a3e0fa350c4b814b7f48aa0e64e9a906bd): `private/bufpkg/bufcheck/lint_test.go` and `private/bufpkg/bufcheck/testdata/lint`. buf is licensed under the Apache-2.0 licence, Copyright 2020-2026 Buf Technologies, Inc. Each fixture names its test function and directory under `source`; the `.proto` texts under `documents` are copies of the testdata files, and `expect` holds the annotations of the test.

The ProtoAPI documents under `protoapi` are built from those files by @api-spec/lint-adapters (protoapi). Regenerate with `node --conditions=source scripts/convert/functions-buf-lint.ts`.
