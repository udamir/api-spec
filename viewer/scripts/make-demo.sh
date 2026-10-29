#!/usr/bin/env bash
# Demo data for the viewer: split the cBridge contract into an ASpec tree and build a repository with branches:
#   main                          baseline import, then a documentation-only change (LB-4100)
#   feature/LB-4242-realm-groups  from the baseline: breaking and non-breaking edits, a removed and an added endpoint
#   feature/LB-5001-user-status   from main: a new response field, a removed response field, a new query parameter
# then export every branch with export.ts.
set -euo pipefail
VIEWER="$(cd "$(dirname "$0")/.." && pwd)"
ROOT="$(cd "$VIEWER/.." && pwd)"
REPO="$VIEWER/.demo/repo"
ASPEC=(npx --prefix "$ROOT" tsx "$ROOT/src/cli/main.ts")

rm -rf "$REPO"; mkdir -p "$REPO"
cat > "$REPO/aspec.yaml" <<'EOF'
format: 1
name: cbridge-client
dialect: "3.1"
layout:
  root: api
split:
  operationIds:
    "GET /api/v1/clients/{client_id}/settings/default": getClientDefaultSettings
EOF
"${ASPEC[@]}" split "$ROOT/data/cBridge-client.openapi.yaml" --out "$REPO" --drop-unused >/dev/null 2>&1 || { echo "split failed"; exit 1; }

cd "$REPO"
git init -q -b main
git -c user.email=demo@example.com -c user.name=demo add -A
GIT=(git -c user.email=demo@example.com -c user.name=demo)
"${GIT[@]}" commit -qm "BASELINE: import cBridge client API"
BASE=$(git rev-parse HEAD)

# main: documentation only (annotation changes)
python3 - <<'PY'
import pathlib
p = pathlib.Path('api/operations/getApiV1Servers/operation.yaml')
s = p.read_text()
p.write_text(s.replace('description: Filter by node', 'description: Filter by node ID; repeat the parameter for several nodes', 1))
PY
"${GIT[@]}" commit -qam "LB-4100: clarify server filters"

git checkout -q -b feature/LB-4242-realm-groups "$BASE"

python3 - <<'PY'
import re, shutil, pathlib
ops = pathlib.Path('api/operations')

def edit(p, old, new, count=1):
    s = p.read_text()
    assert old in s, (p, old)
    p.write_text(s.replace(old, new, count))

# 1. GET /api/v1/core/groups: new required query parameter (breaking), new optional response field (non-breaking)
p = ops / 'getApiV1CoreGroups' / 'operation.yaml'
edit(p, 'parameters:\n', 'parameters:\n  - name: realm\n    in: query\n    description: Realm the groups belong to\n    required: true\n    schema:\n      type: string\n')
edit(p, '          required:\n            - symbolGroups\n          properties:\n', '          required:\n            - symbolGroups\n          properties:\n            total:\n              type: integer\n              description: Number of groups before paging\n')
edit(p, 'summary: Get Symbol Groups', 'summary: Get symbol groups of a realm')

# 2. DELETE /api/v1/users/{userId} removed (breaking)
shutil.rmtree(ops / 'deleteApiV1UsersByUserId')

# 3. New endpoint GET /api/v1/core/groups/{groupId} (non-breaking)
src = ops / 'getApiV1CoreGroups'
dst = ops / 'getApiV1CoreGroupsByGroupId'
shutil.copytree(src, dst)
p = dst / 'operation.yaml'
edit(p, 'x-aspec-route: GET /api/v1/core/groups', 'x-aspec-route: GET /api/v1/core/groups/{groupId}')
edit(p, 'summary: Get symbol groups of a realm', 'summary: Get one symbol group')
edit(p, 'parameters:\n', 'parameters:\n  - name: groupId\n    in: path\n    required: true\n    schema:\n      type: string\n')

# 4. Shared enum gets a new value (risky for response consumers)
edit(pathlib.Path('api/shared/enums/ClientStatusEnum.yaml'), '  - NA\n', '  - NA\n  - SUSPENDED\n')

# 5. Shared type: tighter constraint (breaking for requests)
edit(pathlib.Path('api/shared/types/FirstLastName.yaml'), 'maxLength: 64', 'maxLength: 32')

# 6. Deprecate an operation (deprecated)
p = next(ops.glob('getApiV1Users/operation.yaml'))
edit(p, 'deprecated: false', 'deprecated: true')
PY

"${GIT[@]}" add -A
"${GIT[@]}" commit -qm "LB-4242: realm-scoped symbol groups, drop user deletion"

git checkout -q -b feature/LB-5001-user-status main
python3 - <<'PY'
import pathlib
ops = pathlib.Path('api/operations')
def edit(p, old, new):
    s = p.read_text(); assert old in s, (p, old); p.write_text(s.replace(old, new, 1))
item = ops / 'getApiV1Users' / 'schemas' / 'GetApiV1UsersResponseUsersItem.yaml'
# new optional response field (non-breaking), email no longer returned (breaking for consumers)
edit(item, 'properties:\n', 'properties:\n  status:\n    type: string\n    description: Account state\n    enum:\n      - ACTIVE\n      - LOCKED\n')
edit(item, '  - email\n', '')
edit(item, '  email:\n    type: string\n    format: email\n', '')
# optional query filter (non-breaking)
edit(ops / 'getApiV1Users' / 'operation.yaml', 'parameters:\n', 'parameters:\n  - name: status\n    in: query\n    description: Only users in this state\n    required: false\n    schema:\n      type: string\n      enum:\n        - ACTIVE\n        - LOCKED\n')
PY
"${GIT[@]}" commit -qam "LB-5001: user account status"
git checkout -q main

cd "$ROOT"
npx tsx viewer/scripts/export.ts --repo "$REPO" --out "$VIEWER/public/data"
