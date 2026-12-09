#!/usr/bin/env bash
# Give a git worktree its own databases and env files.
#
#   scripts/worktree-setup.sh <slug> [port]   # run inside the worktree, e.g. `access 3301`
#   scripts/worktree-setup.sh <slug> --drop   # drop forwa_crm_<slug> and forwa_crm_test_<slug>
#
# Creates forwa_crm_<slug> (dev) and forwa_crm_test_<slug> (tests), writes .env.local and
# .env.test.local (copied from the main checkout's .env.local / .env.test with DATABASE_URL and
# APP_URL swapped), installs dependencies, migrates both databases and seeds the dev one.
# .env.test is tracked, so the test override goes in .env.test.local (gitignored), which vitest
# and the scripts read first (see scripts/env.ts).
set -euo pipefail

slug="${1:-}"
arg2="${2:-}"
if [[ ! "$slug" =~ ^[a-z][a-z0-9_-]{0,30}$ ]]; then
  echo "usage: $0 <slug> [port|--drop]   (slug: lowercase letters, digits, - or _)" >&2
  exit 2
fi
db_slug="${slug//-/_}"
case "$db_slug" in scale | test | main) echo "slug '$slug' collides with a shared database" >&2; exit 2 ;; esac

here="$(git rev-parse --show-toplevel)"
main="$(dirname "$(git rev-parse --path-format=absolute --git-common-dir)")"
cd "$here"

env_value() { grep -E "^$2=" "$1" | tail -1 | cut -d= -f2-; }
main_url="$(env_value "$main/.env.local" DATABASE_URL)"
[[ -n "$main_url" ]] || { echo "DATABASE_URL missing in $main/.env.local" >&2; exit 1; }
server="${main_url%%\?*}"
server="${server%/*}"
dev_db="forwa_crm_${db_slug}"
test_db="forwa_crm_test_${db_slug}"
admin_url="$server/postgres"

exists() { [[ "$(psql "$admin_url" -tAc "select 1 from pg_database where datname = '$1'")" == "1" ]]; }

if [[ "$arg2" == "--drop" ]]; then
  for db in "$dev_db" "$test_db"; do
    psql "$admin_url" -qc "drop database if exists \"$db\" with (force)" && echo "dropped $db"
  done
  exit 0
fi

if [[ "$here" == "$main" ]]; then
  echo "refusing to run in the main checkout ($main): it would repoint its .env.local" >&2
  exit 2
fi

for db in "$dev_db" "$test_db"; do
  if exists "$db"; then echo "database $db exists"; else psql "$admin_url" -qc "create database \"$db\"" && echo "created $db"; fi
done

# Copy every other value from the main checkout; swap DATABASE_URL (and APP_URL when a port is given).
rewrite() { # <source> <dest> <db> [port]
  local app_url=""
  [[ "${4:-}" =~ ^[0-9]+$ ]] && app_url="http://localhost:$4"
  {
    echo "# Written by scripts/worktree-setup.sh $slug. Points this worktree at its own database."
    grep -vE '^(DATABASE_URL|APP_URL)=' "$1" | grep -v 'scripts/worktree-setup.sh' || true
    echo "DATABASE_URL=$server/$3"
    echo "APP_URL=${app_url:-$(env_value "$1" APP_URL)}"
  } >"$2"
  echo "wrote $2"
}
rewrite "$main/.env.local" .env.local "$dev_db" "$arg2"
rewrite "$main/.env.test" .env.test.local "$test_db"

unset DATABASE_URL ENV_FILE
pnpm install --frozen-lockfile --prefer-offline
ENV_FILE=.env.test pnpm db:migrate
pnpm db:migrate
pnpm db:seed

echo
echo "worktree '$slug' ready: dev db $dev_db, test db $test_db"
if [[ "$arg2" =~ ^[0-9]+$ ]]; then echo "dev server: pnpm dev -p $arg2"; fi
