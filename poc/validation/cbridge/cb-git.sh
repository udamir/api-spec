#!/bin/bash
APICLI="npx --prefix /Users/damiryusipov/devProjects/jsProjects/apicli tsx /Users/damiryusipov/devProjects/jsProjects/apicli/src/cli/main.ts"
R=/tmp/cb/repo; rm -rf $R; mkdir -p $R; cp -R /tmp/cb/tree/. $R/; cd $R
git init -q -b main; git config user.email poc@example.com; git config user.name poc
$APICLI init . >/tmp/cb/init.out 2>&1; echo "init exit $?"; cat .gitattributes
git add -A; git commit -qm base
$APICLI git install >/dev/null; $APICLI git doctor >/tmp/cb/doctor.out 2>&1; echo "doctor exit $?"
BASE=$(git rev-parse HEAD)
FILES=$(grep -l '^# apispectree:copy' -r api/operations --include='*RuleValidationError.yaml'; grep -rl 'copy-of .*GetApiV1RulesAdjustmentRuleValidationError.yaml' api/operations)
FILES=$(echo "$FILES" | sort -u)
echo "members: $(echo "$FILES" | wc -l)"
# feature: add property 'hint' to every member + enum value routeId
git checkout -qb feature
for f in $FILES; do python3 - "$f" <<'PY'
import sys;p=sys.argv[1];s=open(p).read()
s=s.replace("properties:\n","properties:\n  hint:\n    type: string\n    description: Human-readable hint\n",1)
s=s.replace("      - serverId\n","      - serverId\n      - routeId\n",1)
open(p,'w').write(s)
PY
done
git commit -qam "add hint to RuleValidationError copies"
# main: add property 'details' at the same position in 3 members + enum value nodeId
git checkout -q main
for f in $(echo "$FILES" | head -3); do python3 - "$f" <<'PY'
import sys;p=sys.argv[1];s=open(p).read()
s=s.replace("properties:\n","properties:\n  details:\n    type: object\n",1)
s=s.replace("      - serverId\n","      - serverId\n      - nodeId\n",1)
open(p,'w').write(s)
PY
done
git commit -qam "add details to 3 members"
git checkout -q feature
start=$(python3 -c 'import time;print(time.time())')
git merge --no-edit main >/tmp/cb/merge.out 2>&1 && echo "git merge: clean" || echo "git merge: conflicts"
end=$(python3 -c 'import time;print(time.time())')
python3 -c "print('merge wall s', round($end-$start,2))"
$APICLI merge --report json=/tmp/cb/merge.json >/dev/null 2>&1; echo "apicli merge exit $?"
$APICLI check . --report json=/tmp/cb/check-merged.json >/dev/null 2>&1; echo "check after merge exit $?"
git diff --stat HEAD~1 | tail -1
head -20 $(echo "$FILES" | head -1) | grep -v '^#'
$APICLI review . --base $BASE --report json=/tmp/cb/review.json,md=/tmp/cb/review.md >/dev/null 2>&1; echo "review exit $?"
