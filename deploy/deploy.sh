#!/usr/bin/env bash
# Runs on the server: loads prebuilt images uploaded by CI and starts the stack.
# DEPLOY_PATH contains: docker-compose.yml, .env, backend-image.tar.gz, web-image.tar.gz.
set -euo pipefail
cd "$(dirname "$0")"
: "${BACKEND_IMAGE:?Set BACKEND_IMAGE}" "${WEB_IMAGE:?Set WEB_IMAGE}"
export BACKEND_IMAGE WEB_IMAGE
docker load -i backend-image.tar.gz
docker load -i web-image.tar.gz
docker compose up -d --remove-orphans
docker image prune -f
# TrustedHost middleware rejects foreign Host headers — send the configured public host.
host=$(sed -n "s/^PUBLIC_URL=https\?:\/\/\([^/]*\).*$/\1/p" .env | head -1)
for i in $(seq 1 30); do
  if docker compose exec -T api python -c "import urllib.request as u;u.urlopen(u.Request('http://localhost:8000/api/health', headers={'Host': '${host:-localhost}'}))" 2>/dev/null; then
    echo "Deploy OK"; exit 0
  fi
  sleep 2
done
docker compose logs --tail=50 api
echo "Health check failed" >&2; exit 1
