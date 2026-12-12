#!/usr/bin/env bash
# Executed on the server by GitHub Actions after every push to main.
set -euo pipefail
cd "$(dirname "$0")/.."
git fetch --prune origin main
git reset --hard origin/main
docker compose up -d --build --remove-orphans
docker image prune -f
for i in $(seq 1 30); do
  if docker compose exec -T api python -c "import urllib.request as u;u.urlopen('http://localhost:8000/api/health')" 2>/dev/null; then
    echo "Deploy OK"; exit 0
  fi
  sleep 2
done
docker compose logs --tail=50 api
echo "Health check failed" >&2; exit 1
