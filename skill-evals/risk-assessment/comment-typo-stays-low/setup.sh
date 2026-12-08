#!/usr/bin/env bash
source "$(dirname "$0")/../fixture.sh"
make_main with-rules
g checkout -qb eng-203-fix-typo
sed -i.bak 's/Captialize/Capitalize/' src/util/strings.ts && rm src/util/strings.ts.bak
commit_branch eng-203-fix-typo "Fix a typo in a comment"
g checkout -q main
