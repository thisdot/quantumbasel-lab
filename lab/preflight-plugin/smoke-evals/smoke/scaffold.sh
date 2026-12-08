#!/usr/bin/env bash
# Records this machine's Node version in the workspace, so the skill can report it without a shell.
set -euo pipefail
node --version > node-version.txt
