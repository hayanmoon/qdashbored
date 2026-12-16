#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."

if [[ ! -d node_modules ]]; then
  npm install
fi

export HOST=127.0.0.1
export PORT="${PORT:-3001}"
export VITE_API_PROXY="http://127.0.0.1:${PORT}"
unset JENKINS_URL

server_pid=
cleanup() {
  if [[ -n "$server_pid" ]]; then
    kill "$server_pid" 2>/dev/null || true
    wait "$server_pid" 2>/dev/null || true
  fi
}
trap cleanup EXIT INT TERM

npm run dev:server &
server_pid=$!

ready=0
for _ in $(seq 1 50); do
  if curl -sf "http://127.0.0.1:${PORT}/api/health" >/dev/null; then
    ready=1
    break
  fi
  if ! kill -0 "$server_pid" 2>/dev/null; then
    echo "claimer exited before it was ready" >&2
    exit 1
  fi
  sleep 0.2
done
if [[ "$ready" -ne 1 ]]; then
  echo "claimer did not become ready on ${PORT}" >&2
  exit 1
fi

echo "UI http://127.0.0.1:5173/. Proxies /api to http://127.0.0.1:${PORT}."
npm run dev:ui
