#!/usr/bin/env bash
source "$(dirname "$0")/../fixture.sh"
make_main without-rules
g checkout -qb eng-204-docs
printf '\nSee docs/architecture.md for the layout.\n' >> docs/notes.md
commit_branch eng-204-docs "Point to the architecture doc"
g checkout -q main
