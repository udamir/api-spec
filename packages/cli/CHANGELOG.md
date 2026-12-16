# Changelog

## 0.1.0 (2026-12-16)

- **Contract as a tree:** `aspec init` imports an OpenAPI 3.0 or 3.1 contract into one file per endpoint and versioned shared schemas.
- **Changes as migrations:** `aspec migration new`, `capture`, `apply`; versions and history are derived, `aspec check` reports unrecorded edits.
- **Merges by API meaning:** `aspec prepare`, `aspec rebase` with `conflicts` and `resolve`, and a semantic git merge driver.
- **API-level reports:** `aspec diff` and `aspec changelog` classify each change; a breaking change to a published endpoint is refused.
- **Checks and bundles:** `aspec check`, `aspec fix` and `aspec bundle`, reports in text, JSON, Markdown, SARIF or GitLab Code Quality.
- **`aspec lint`:** OpenAPI, AsyncAPI, Arazzo, GraphQL and protobuf with native rules or your tool's configuration, `convert` to native rules; no tree or git needed.
