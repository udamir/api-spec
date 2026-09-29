# E-23 base store: path mapping (P-4) and authentication (P-5)

Status: decided on the POC-H2 stub emulations. Real GitLab and Nexus runs are pending (no credentials in this environment; the `sonatype/nexus3` image did not finish pulling within the time budget). The `-r` test cases in `E-23.test.ts` are the ones to run against real stores.

## P-4 path mapping

The sync record always stores the logical path `<url>/<name>/<source>/<sha256>.yaml` (DD Appendix B.1). TR-016 checks this logical path offline, independent of the store type. The client (`src/split/store.ts`) maps it to a physical URL per `split.baseStore.type`:

| Type | `split.baseStore.url` | Physical URL | Overwrite refusal |
| --- | --- | --- | --- |
| `http` (default) | any prefix | the logical path | the store must refuse `PUT` to an existing path (stub: 409) |
| `nexus-raw` | `https://<nexus>/repository/<raw-hosted-repo>` | the logical path | deployment policy "Disable redeploy" (Nexus answers 400) |
| `gitlab-generic` | `https://<gitlab>/api/v4/projects/<id>/packages/generic` | `<url>/<name>.<source>.<sha256>/1.0.0/<sha256>.yaml` | "Allow duplicates" off for generic packages (GitLab answers 403 "Duplicate package is not allowed") |

Why the hash goes into the GitLab package name and not the version: GitLab documents the generic package version as `\A\d+\.\d+\.\d+\z`, so the DD's suggestion `0.0.0-<sha256 prefix>` is rejected, and a shared version per `<name>/<source>` would make the second base a duplicate under GitLab's per-package-version rule (TC-E23-03 shows both failures on the stub). `.` separates name and source because both may contain `-` (`a-b` + `c` and `a` + `b-c` would otherwise collide). Cost: one GitLab package per base in the registry UI; a cleanup policy must not match `<name>.<source>.*`.

## P-5 authentication

`split.baseStore.auth` (the manifest schema already allows a string):

| Value | Header | Use |
| --- | --- | --- |
| `bearer` (default for `http`, `gitlab-generic`) | `Authorization: Bearer <token>` | generic stores; GitLab personal, project and group access tokens |
| `header:<Name>` | `<Name>: <token>` | GitLab `header:PRIVATE-TOKEN`; GitLab CI `header:JOB-TOKEN` with `tokenEnv: CI_JOB_TOKEN` |
| `basic` (default for `nexus-raw`) | `Authorization: Basic base64(<user>:<password>)` | Nexus; the token variable holds `<user>:<password>`. GitLab also accepts `gitlab-ci-token:<job token>` or `<any user>:<token>` |

The token is read from `process.env[tokenEnv]` inside one closure at request time, sent only to the configured origin (cross-origin redirects are refused before any request goes there), and never included in errors, which carry the URL without credentials, query or fragment, and the status. TC-E23-11 greps all error output, measurements and notes of the suite for the token and its Base64 forms.

## Client behaviour (DD §6.13.11)

- `put`: `HEAD` (falls back to `GET` on 405/501); when the path exists, the stored bytes are downloaded and verified and `created: false` is returned; otherwise `PUT`. A refusal after a lost race is accepted when the stored bytes verify. A hash mismatch on an existing path is exit 3, not a silent success.
- `get`: 404/410 is exit 3 naming the logical path and `--base-file`; a hash mismatch is exit 3.
- `probe` / `probeOrThrow`: verifies the base, then forces a second `PUT`; a 2xx means the store accepts overwrites and fails with exit 3 and the store type's setup instruction.
- Timeouts 30 s per request, 3 retries with exponential backoff on 5xx, network errors and timeouts; no retries on 4xx; 401 is reported with the variable name, never its value.
- Proxies: `HTTPS_PROXY`/`HTTP_PROXY`/`NO_PROXY` (CONNECT tunnel for HTTPS, absolute-URI forwarding for HTTP). Node's `fetch` honours these only with `NODE_USE_ENV_PROXY=1` set at process start, so the client uses `node:http`/`node:https` directly. Extra CAs: client option `ca` (the CLI can use `NODE_EXTRA_CA_CERTS`).

## Setup notes for HLD §9.1

- GitLab: Settings > Packages and registries > Duplicate packages: turn off "Allow duplicates" for generic packages (project or group), no cleanup policy for the base packages, a token with `api` (or `write_package_registry` for deploy tokens) scope; in CI use `auth: header:JOB-TOKEN` and `tokenEnv: CI_JOB_TOKEN` (the job token can publish to the same project).
- Nexus: a raw hosted repository with deployment policy "Disable redeploy", no cleanup policy on it, a user with `nx-repository-view-raw-<repo>-add` and `-read`; `auth: basic` with `<user>:<password>` in the token variable.
- `apicli split --sync --dry-run` runs the probe and prints the matching instruction when the store accepts a second upload.

## Running the real-store cases

Nexus in Docker (about 600 MB image, 2–3 minutes to start): `docker run -d -p 8081:8081 sonatype/nexus3`, read `/nexus-data/admin.password` from the container, create a raw hosted repository with `writePolicy: ALLOW_ONCE` through `POST /service/rest/v1/repositories/raw/hosted`, then point `createBaseStore({ type: 'nexus-raw', url: 'http://localhost:8081/repository/<repo>', auth: 'basic', ... })` at it. GitLab: a sandbox project with duplicates off and a project access token in `POC_BASE_TOKEN`.
