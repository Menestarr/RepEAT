#!/usr/bin/env bash
# Tests SQL (supabase/tests/*.test.sql) sur un Postgres local, une base neuve par fichier :
# bootstrap.sql (simulation de Supabase), migrations, puis le test.
# Un test qui commence par « -- migrations avant : <préfixe> » ne reçoit que les migrations antérieures
# (test de mise à jour : il applique lui-même les suivantes avec \ir).
#
# Serveur : PG_TEST_URL (URL d'un superutilisateur, ex. conteneur de CI), sinon un cluster jetable
# créé avec initdb (PATH ou /usr/lib/postgresql/*/bin). Sans Postgres : tests ignorés, sauf si
# PG_TEST_REQUIRED=1 (CI), où c'est un échec.
# Arguments facultatifs : noms des tests à lancer (« run.sh products product_trust »), tous par défaut.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
root="$(dirname "$here")"

skip() {
  echo "Tests SQL ignorés : $1" >&2
  if [[ "${PG_TEST_REQUIRED:-}" == "1" ]]; then exit 1; fi
  exit 0
}

find_bin() {
  if command -v initdb >/dev/null 2>&1; then dirname "$(command -v initdb)"; return; fi
  local d
  d="$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -n 1 || true)"
  [[ -n "$d" && -x "$d/initdb" ]] && echo "$d"
}

if [[ -n "${PG_TEST_URL:-}" ]]; then
  url="$PG_TEST_URL"
  command -v psql >/dev/null 2>&1 || skip "psql introuvable."
  psql=(psql)
else
  bin="$(find_bin || true)"
  [[ -n "$bin" ]] || skip "Postgres introuvable (ni PG_TEST_URL, ni initdb)."
  psql=("$bin/psql")
  tmp="$(mktemp -d)"
  run=()
  if [[ "$(id -u)" == "0" ]]; then
    # Postgres refuse de tourner en root.
    id -u postgres >/dev/null 2>&1 || skip "exécuté en root sans utilisateur postgres."
    chown postgres "$tmp"
    run=(runuser -u postgres --)
  fi
  cleanup() {
    "${run[@]}" "$bin/pg_ctl" -D "$tmp/data" -m immediate stop >/dev/null 2>&1 || true
    rm -rf "$tmp"
  }
  trap cleanup EXIT
  # UTF-8 comme Supabase et l'image de CI ; locale C : lower() ne traite que l'ASCII, cas le plus strict.
  "${run[@]}" "$bin/initdb" -D "$tmp/data" -A trust -U postgres -E UTF8 --locale=C --no-sync >/dev/null
  "${run[@]}" "$bin/pg_ctl" -D "$tmp/data" -w -l "$tmp/log" \
    -o "-k $tmp -c listen_addresses='' -c fsync=off" start >/dev/null || { cat "$tmp/log" >&2; exit 1; }
  url="postgresql://postgres@/postgres?host=$tmp"
fi

with_db() { # URL de la base $1 sur le même serveur
  local base="${url%%\?*}" query=""
  [[ "$url" == *\?* ]] && query="?${url#*\?}"
  echo "${base%/*}/$1$query"
}

q() { "${psql[@]}" "$1" -X -q -v ON_ERROR_STOP=1 "${@:2}"; }

export PGOPTIONS="${PGOPTIONS:-} -c client_min_messages=warning"
failed=0
for test in "$here"/*.test.sql; do
  name="$(basename "$test" .test.sql)"
  [[ $# -gt 0 && " $* " != *" $name "* ]] && continue
  db="repeat_test_${name//[^a-z0-9]/_}"
  q "$url" -c "drop database if exists $db" -c "create database $db" >/dev/null
  args=(-v "conn=$(with_db "$db")" -f "$here/bootstrap.sql")
  before="$(sed -n '1s/^-- migrations avant : //p' "$test")"
  for m in "$root"/migrations/*.sql; do
    [[ -n "$before" && ! "$(basename "$m")" < "$before" ]] && continue
    args+=(-f "$m")
  done
  args+=(-f "$test")
  if out="$(q "$(with_db "$db")" "${args[@]}" 2>&1 >/dev/null)"; then
    echo "ok    $name"
  else
    echo "ÉCHEC $name"
    echo "$out" | sed 's/^/      /'
    failed=1
  fi
  q "$url" -c "drop database if exists $db" >/dev/null
done

exit "$failed"
