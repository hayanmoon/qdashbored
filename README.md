# QueueDash

QueueDash is a Jenkins run queue. You add a job with `POST /api/queue`. Each Jenkins job name has its own FIFO. A node runs a row only when that node has every label on the row.

## Run QueueDash locally

```bash
npm install
bash scripts/run-local.sh
```

The script starts the claimer on `127.0.0.1:3001` and the UI at `http://127.0.0.1:5173/`. The UI proxies `/api` to the claimer. The script unsets `JENKINS_URL`, so rows stay queued. The database file is `data/queuedash.sqlite`. If the UI cannot reach the claimer, it keeps the last queue it loaded and shows an offline message while it retries. Before the first successful load, the queue is empty.

You can start the two processes yourself:

```bash
npm run dev:server
npm run dev:ui
```

`bash scripts/run-docker.sh` builds the image `queuedash` and publishes the UI on `127.0.0.1:5173`. The claimer listens on port `3001` inside the container. That script does not publish port `3001` on the host.

## Place rows on sample nodes

Start the claimer with `JENKINS_CAPACITY=0`. It places rows on four sample nodes named `node1` through `node4`. It does not call Jenkins. Leave `JENKINS_CAPACITY` unset when you want a real Jenkins server. If `JENKINS_URL` is unset or Jenkins does not answer, the claimer does not use the sample nodes. Rows stay queued.

## Point QueueDash at your Jenkins

```bash
JENKINS_URL=http://127.0.0.1:8080 npm run dev:server
```

Use your Jenkins base URL. Do not set `JENKINS_CAPACITY=0` in that shell. The claimer reads online agents from `GET /computer/api/json`. When an agent has every label and a free executor, the claimer posts `/build` or `/buildWithParameters` for that job.

## Add a job

```bash
curl -s -X POST http://127.0.0.1:3001/api/queue \
  -H 'content-type: application/json' \
  -d '{"name":"pull-request","labels":["pr"]}'
```

`GET http://127.0.0.1:3001/api/health` reports `store` `sqlite`. `GET /api/state` returns the row. The same post works through the UI at `http://127.0.0.1:5173/api/queue`.

In the UI, **Edit queue** locks new claims for 3 minutes. Apply or Discard releases the lock.

## Listen on another host

```bash
HOST=0.0.0.0 PORT=3001 \
  QUEUE_API_TOKEN="$(openssl rand -hex 24)" \
  ALLOWED_ORIGINS=https://your-ui.example.com \
  npm run start:server
```

`HOST=0.0.0.0` refuses to start until `QUEUE_API_TOKEN` is set. Pass the same variables into Docker. The image name is `queuedash`.

```bash
docker build -t queuedash .
docker run --rm -p 3001:3001 \
  -e HOST=0.0.0.0 \
  -e QUEUE_API_TOKEN \
  -e ALLOWED_ORIGINS=https://your-ui.example.com \
  -v queuedash-data:/app/data \
  queuedash
```

## Set the environment

Start the claimer with these variables.

| Variable | Default | What it does |
| --- | --- | --- |
| `PORT` | `3001` | Claimer port |
| `HOST` | `127.0.0.1` | Bind address. `0.0.0.0` requires `QUEUE_API_TOKEN` |
| `QUEUE_DB_PATH` | `data/queuedash.sqlite` | SQLite file |
| `QUEUE_API_TOKEN` | unset | Bearer token. Required when `HOST` is not loopback |
| `ALLOWED_ORIGINS` | `http://127.0.0.1:5173`, `http://localhost:5173` | Browser origins allowed to call the API |
| `JENKINS_URL` | unset | Jenkins base URL. Unset or unreachable leaves rows queued |
| `JENKINS_TRIGGER` | on | `0` does not post builds |
| `JENKINS_CAPACITY` | live agents | `0` uses the four sample nodes |
| `QUEUE_RUN_MS` | `12000` | How long a sample-node run stays running |
| `QUEUE_TICK_MS` | `1000` | How often the claimer tries to place rows |
| `QUEUE_START_WAIT_MS` | `180000` | How long a Jenkins handoff may wait before the claimer releases the node |
| `VITE_API_BASE` | empty | UI build-time API origin when `/api` is not proxied |
| `LOG_LEVEL` | `info` | Claimer log level. `silent` prints nothing |

## Run the tests

Run `npm test` for the Node tests.

Run `npm run test:e2e` for the browser tests.
