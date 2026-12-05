#!/usr/bin/env bash
# Points git at .githooks/ so commits and pushes run the checks.
# Runs automatically on `npm install` / `npm ci`; safe to run again.
cd "$(dirname "$0")/.."
if git rev-parse --git-dir >/dev/null 2>&1; then
  git config core.hooksPath .githooks
  echo "git hooks installed (.githooks)"
else
  echo "Not a git repository: run 'git init' first, then 'npm run hooks'." >&2
fi
