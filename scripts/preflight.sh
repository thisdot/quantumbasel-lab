#!/usr/bin/env bash
# Preflight for the QuantumBasel Claude Code lab.
# Run from the repo root:  npm run preflight   (or: bash scripts/preflight.sh)
# Ends with a one-case `claude plugin eval` smoke test: one short model call on
# your Claude seat, about a minute. Add --skip-eval for a quick rerun without it.
set -uo pipefail
cd "$(dirname "$0")/.."

skip_eval=0
for arg in "$@"; do
  case "$arg" in
    --skip-eval) skip_eval=1 ;;
    --with-eval) ;;   # the old flag: the eval now runs by default
    *) echo "Unknown option $arg (use --skip-eval to skip the eval smoke test)" >&2; exit 2 ;;
  esac
done

fails=0
ok()   { printf '  \033[32m✓\033[0m %s\n' "$1"; }
bad()  { printf '  \033[31m✗\033[0m %s\n     → %s\n' "$1" "$2"; fails=$((fails + 1)); }
warn() { printf '  \033[33m!\033[0m %s\n     → %s\n' "$1" "$2"; }

# version_ge 2.1.300 2.1.269 → true
version_ge() { [ "$(printf '%s\n%s\n' "$2" "$1" | sort -V | head -n1)" = "$2" ]; }

echo "Checking your machine for the lab..."

case "$(uname -s)" in
  Darwin) ok "macOS $(sw_vers -productVersion 2>/dev/null)";;
  Linux)  ok "Linux"
          command -v bwrap >/dev/null && command -v socat >/dev/null \
            && ok "bubblewrap and socat (sandbox)" \
            || warn "bubblewrap/socat missing (the lab's evals don't need them; only evals that grant Bash do)" "If you want them: sudo apt-get install -y bubblewrap socat";;
  *)      bad "Unsupported OS $(uname -s)" "Use the devcontainer (see README)";;
esac

if command -v node >/dev/null; then
  v=$(node -p 'process.versions.node')
  version_ge "$v" 20.0.0 && ok "Node $v" || bad "Node $v is too old" "Install Node 20 or newer (e.g. brew install node@22)"
else
  bad "Node not found" "Install Node 22: brew install node@22"
fi

if command -v git >/dev/null; then
  v=$(git --version | awk '{print $3}')
  version_ge "$v" 2.31.0 && ok "git $v" || bad "git $v is too old for claude plugin eval" "brew install git"
else
  bad "git not found" "xcode-select --install"
fi

if command -v claude >/dev/null; then
  v=$(claude --version 2>/dev/null | awk '{print $1}')
  version_ge "$v" 2.1.269 && ok "Claude Code $v" || bad "Claude Code $v is older than 2.1.269, which module 2 needs for claude plugin eval" "claude update"
  if claude auth status 2>/dev/null | grep -q '"loggedIn": *true'; then
    ok "Signed in to Claude Code"
  else
    bad "Not signed in to Claude Code" "Run: claude, then /login with your QuantumBasel Team account"
  fi
  if [ -n "${ANTHROPIC_API_KEY:-}" ]; then
    warn "ANTHROPIC_API_KEY is set in your shell" "The lab runs on your Claude seat, not an API key. Unset it for the lab: unset ANTHROPIC_API_KEY"
  fi
else
  bad "Claude Code not found" "Install: https://code.claude.com/docs/en/setup"
fi

if [ -d node_modules ] || npm ci --silent >/dev/null 2>&1; then
  ok "npm dependencies installed"
else
  bad "npm ci failed" "Check network or proxy settings, then run npm ci"
fi

if [ "$(git config core.hooksPath 2>/dev/null)" = ".githooks" ]; then
  ok "git hooks installed (checks run on every commit and push)"
else
  warn "git hooks not installed (they run the checks on every commit and push)" "Run: npm run hooks"
fi

if npx --no-install tsc -p tsconfig.json --noEmit >/dev/null 2>&1 && npx --no-install vitest run >/dev/null 2>&1; then
  ok "Lab app type-checks and its tests pass"
else
  bad "Lab app tests failed" "Run npm run ci to see why"
fi

# The same features module 2's evals use: a scaffold script, a skill, a Write grant.
if [ "$skip_eval" -eq 1 ]; then
  warn "Skipped the claude plugin eval smoke test (--skip-eval)" "Run npm run preflight without it once before you start the exercises"
elif ! command -v claude >/dev/null; then
  :   # already reported above
elif [ "$fails" -gt 0 ]; then
  warn "Skipped the claude plugin eval smoke test until the checks above pass" "Fix them, then run npm run preflight again"
else
  # In a terminal the progress line is replaced by the result; in a log it stays, aligned with the rest.
  if [ -t 1 ]; then printf '  \033[2m…\033[0m Running a one-case claude plugin eval (one short model call, about a minute)'
  else printf '  … Running a one-case claude plugin eval (one short model call, about a minute)\n'; fi
  clear_line() { [ -t 1 ] && printf '\r\033[K'; return 0; }
  if claude plugin eval lab/preflight-plugin --runs 1 --ablation none --no-publish --trust-plugin --scaffold --allow-tools Write >/tmp/lab-preflight-eval.log 2>&1; then
    clear_line; ok "claude plugin eval works on this machine"
  else
    clear_line; bad "claude plugin eval failed" "See /tmp/lab-preflight-eval.log; if it mentions managed settings, tell the trainers"
  fi
fi

echo
if [ "$fails" -eq 0 ]; then
  printf "\033[32mAll checks passed. You're ready for the lab.\033[0m\n"
else
  printf "\033[31m%d check(s) failed.\033[0m Fix them, or use the devcontainer (see the README).\n" "$fails"
  exit 1
fi
