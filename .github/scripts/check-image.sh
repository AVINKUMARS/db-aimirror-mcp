#!/usr/bin/env bash
# Checks that a built image starts and answers in both modes.
# Usage: check-image.sh IMAGE   (needs PostgreSQL on localhost:5432)
set -euo pipefail
image="$1"
db="postgres://postgres:postgres@localhost:5432/postgres"
init='{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"ci","version":"1"}}}'

echo "stdio"
{ echo "$init"; sleep 5; } \
  | docker run -i --rm --network host -e DATABASE_URL="$db" "$image" --stdio \
  | jq -e '.result.serverInfo.name == "postgres-aimirror-mcp"'

echo "HTTP"
id="$(docker run -d --network host -e DATABASE_URL="$db" -e MCP_API_KEY=ci-key "$image")"
trap 'docker logs "$id"; docker rm -f "$id" >/dev/null' EXIT
for _ in $(seq 1 20); do
  curl -sf http://localhost:3000/health && break
  sleep 1
done
curl -sf http://localhost:3000/health | jq -e '.status == "ok"'
test "$(docker exec "$id" id -un)" = "node"
