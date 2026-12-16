#!/usr/bin/env bash
# docker compose for the production layout: the example compose file plus the OCI additions.
# Runs from the relay directory whatever the caller's directory is.
#
#   deploy/compose.sh up -d --build
#   deploy/compose.sh exec -T relay node src/cli.ts block <hostId>
set -euo pipefail

relay_dir=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
env_file=${K3_COMPOSE_ENV:-/etc/k3-relay/compose.env}

cd "$relay_dir"
compose=(docker compose --env-file "$env_file" -f docker-compose.example.yml -f deploy/docker-compose.oci.yml)

# 公式リレーの再作成前に、実際にコンテナに渡る設定を検査する。秘密値は表示しない。
case "${1:-}" in
  up|create)
    "${compose[@]}" config --format json | python3 deploy/check-fcm.py
    ;;
esac
if [[ ${1:-} == up && ( " $* " == *" -d "* || " $* " == *" --detach "* || " $* " == *" --wait "* ) ]]; then
  "${compose[@]}" "$@"
  domain=$("${compose[@]}" config --format json | jq -er '.services.caddy.environment.RELAY_DOMAIN')
  if [[ "$domain" == relay.k3.kinocode.jp ]]; then
    sh scripts/verify-live.sh https://relay.k3.kinocode.jp \
      "$("${compose[@]}" config --format json | jq -er '.services.relay.environment.IMAGE_DIGEST')" \
      "$("${compose[@]}" config --format json | jq -er '.services.relay.build.args.GIT_COMMIT')"
  fi
  exit 0
fi
exec "${compose[@]}" "$@"
