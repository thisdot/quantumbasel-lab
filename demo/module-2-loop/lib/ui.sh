# Small terminal helpers shared by run.sh and replay.sh.
if [ -t 1 ] || [ -n "${FORCE_COLOR:-}" ]; then B=$'\e[1m'; D=$'\e[2m'; C=$'\e[36m'; R=$'\e[0m'; else B=; D=; C=; R=; fi
banner() { printf '\n%s━━ %s%s  %s%s%s\n' "$C" "$1" "$R" "$B" "$2" "$R"; }
step() { printf '%s▸ %s%s\n' "$D" "$1" "$R"; }
# Light markdown for the terminal: bold headings, everything else as written.
show_md() { sed -e "s/^\(#\{1,6\} .*\)$/${B}\1${R}/" "$1"; }
