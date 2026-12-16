#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."

if ! command -v docker >/dev/null 2>&1; then
  echo "docker is not on PATH" >&2
  exit 1
fi

docker build -t queuedash .

echo "UI http://127.0.0.1:5173/. Proxies /api to the claimer in the container."

docker run --rm -p 5173:5173 \
  -e HOST=127.0.0.1 \
  -e PORT=3001 \
  -e VITE_API_PROXY=http://127.0.0.1:3001 \
  -v queuedash-data:/app/data \
  queuedash \
  sh -c 'set -eu
npm run start:server &
pid=$!
trap "kill \$pid 2>/dev/null || true" INT TERM
npm run preview -- --host 0.0.0.0 --port 5173
code=$?
kill \$pid 2>/dev/null || true
exit \$code'
