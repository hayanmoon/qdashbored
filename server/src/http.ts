import type { IncomingMessage, ServerResponse } from 'node:http'
import { logger } from './logger.ts'
import {
  applyEdit,
  clearStopped,
  dbInfo,
  discardEdit,
  EditLockConflictError,
  enqueue,
  enterEdit,
  forceEnterEdit,
  getState,
  normalizeQueueParams,
  remove,
  reorder,
  reset,
  stop,
  tick,
} from './queue.ts'

const MAX_BODY_BYTES = 64 * 1024

type JsonObject = { [key: string]: JsonValue }
type JsonValue =
  | null
  | boolean
  | number
  | string
  | Array<JsonValue>
  | JsonObject

function parseJsonValue(raw: string): JsonValue {
  return JSON.parse(raw) as JsonValue
}

export function apiToken(): string | undefined {
  const t = process.env.QUEUE_API_TOKEN?.trim()
  return t || undefined
}

function allowedOrigins(): Set<string> {
  const raw = process.env.ALLOWED_ORIGINS?.trim()
  if (raw) {
    return new Set(
      raw
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    )
  }
  return new Set([
    'http://127.0.0.1:5173',
    'http://localhost:5173',
  ])
}

function applyCors(req: IncomingMessage, res: ServerResponse) {
  const origin = req.headers.origin
  if (!origin) {return}
  if (!allowedOrigins().has(origin)) {return}
  res.setHeader('Access-Control-Allow-Origin', origin)
  res.setHeader('Vary', 'Origin')
  res.setHeader('Access-Control-Allow-Headers', 'content-type, authorization')
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS')
}

function readJson(req: IncomingMessage): Promise<JsonValue> {
  return new Promise((resolve, reject) => {
    const chunks: Array<Buffer> = []
    let total = 0
    req.on('data', (c: Buffer) => {
      total += c.length
      if (total > MAX_BODY_BYTES) {
        reject(Object.assign(new Error('Request body too large'), { status: 413 }))
        req.destroy()
        return
      }
      chunks.push(Buffer.from(c))
    })
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8')
      if (!raw) {
        resolve({})
        return
      }
      try {
        resolve(parseJsonValue(raw))
      } catch (error) {
        reject(error)
      }
    })
    req.on('error', reject)
  })
}

function logRequest(req: IncomingMessage, status: number, error?: unknown): void {
  const path = req.url?.split('?')[0] ?? ''
  const fields = { method: req.method, path, status }
  if (status >= 500) {
    logger.error(error === undefined ? fields : { ...fields, err: error }, 'request failed')
    return
  }
  logger.info(fields, 'request')
}

function sendJson(
  req: IncomingMessage,
  res: ServerResponse,
  status: number,
  body: unknown,
  error?: unknown,
) {
  applyCors(req, res)
  const payload = JSON.stringify(body)
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json')
  res.end(payload)
  logRequest(req, status, error)
}

function authorize(req: IncomingMessage): true | { status: number; error: string } {
  const expected = apiToken()
  if (process.env.NODE_ENV === 'production' && !expected) {
    return { status: 503, error: 'API locked. Set QUEUE_API_TOKEN.' }
  }
  if (!expected) {return true}

  const header = req.headers.authorization ?? ''
  const match = /^Bearer\s+(.+)$/i.exec(header)
  const got = match?.[1]?.trim()
  if (!got || got !== expected) {
    return { status: 401, error: 'Unauthorized' }
  }
  return true
}

export async function handleApi(
  req: IncomingMessage,
  res: ServerResponse,
): Promise<boolean> {
  const url = req.url?.split('?')[0] ?? ''
  if (!url.startsWith('/api/')) {return false}

  if (req.method === 'OPTIONS') {
    applyCors(req, res)
    res.statusCode = 204
    res.end()
    logRequest(req, 204)
    return true
  }

  try {
    if (req.method === 'GET' && url === '/api/health') {
      const info = dbInfo()
      sendJson(req, res, 200, {
        ok: true,
        store: info.kind,
        label: info.label,
        auth: apiToken() ? 'token' : 'loopback',
      })
      return true
    }

    const auth = authorize(req)
    if (auth !== true) {
      sendJson(req, res, auth.status, { error: auth.error })
      return true
    }

    if (req.method === 'GET' && url === '/api/state') {
      sendJson(req, res, 200, await getState())
      return true
    }

    if (req.method === 'POST' && url === '/api/queue') {
      const body = (await readJson(req)) as {
        name?: string
        labels?: Array<string>
        params?: unknown
      }
      if (!body.name || !Array.isArray(body.labels)) {
        sendJson(req, res, 400, {
          error: 'name and labels[] required',
        })
        return true
      }
      try {
        const params = normalizeQueueParams(body.params)
        sendJson(req, res, 201, await enqueue(body.name, body.labels, params))
      } catch (error) {
        sendJson(req, res, 400, {
          error: error instanceof Error ? error.message : 'bad enqueue',
        })
      }
      return true
    }

    if (req.method === 'POST' && url === '/api/tick') {
      sendJson(req, res, 200, await tick())
      return true
    }

    if (req.method === 'POST' && url === '/api/reset') {
      sendJson(req, res, 200, await reset())
      return true
    }

    if (req.method === 'POST' && url === '/api/edit/enter') {
      const body = (await readJson(req)) as { name?: string }
      try {
        sendJson(req, res, 200, await enterEdit(body.name ?? ''))
      } catch (error) {
        if (error instanceof EditLockConflictError) {
          sendJson(req, res, 409, {
            error: error.message,
            editLock: error.editLock,
          })
          return true
        }
        throw error
      }
      return true
    }

    if (req.method === 'POST' && url === '/api/edit/force') {
      const body = (await readJson(req)) as { name?: string }
      sendJson(req, res, 200, await forceEnterEdit(body.name ?? ''))
      return true
    }

    if (req.method === 'POST' && url === '/api/edit/apply') {
      const body = (await readJson(req)) as { token?: string }
      sendJson(req, res, 200, await applyEdit(body.token ?? ''))
      return true
    }

    if (req.method === 'POST' && url === '/api/edit/discard') {
      const body = (await readJson(req)) as { token?: string }
      sendJson(req, res, 200, await discardEdit(body.token ?? ''))
      return true
    }

    if (req.method === 'POST' && url === '/api/reorder') {
      const body = (await readJson(req)) as {
        jobName?: string
        listId?: string
        orderedIds?: Array<string>
        token?: string
      }
      const jobName = body.jobName ?? body.listId
      if (!jobName) {
        sendJson(req, res, 400, { error: 'jobName required' })
        return true
      }
      sendJson(
        req,
        res,
        200,
        await reorder(jobName, body.orderedIds ?? [], body.token ?? ''),
      )
      return true
    }

    if (req.method === 'POST' && url === '/api/stop') {
      const body = (await readJson(req)) as { queueId?: string }
      if (!body.queueId) {
        sendJson(req, res, 400, { error: 'queueId required' })
        return true
      }
      sendJson(req, res, 200, await stop(body.queueId))
      return true
    }

    if (req.method === 'POST' && url === '/api/remove') {
      const body = (await readJson(req)) as {
        queueId?: string
        token?: string
      }
      if (!body.queueId) {
        sendJson(req, res, 400, { error: 'queueId required' })
        return true
      }
      sendJson(
        req,
        res,
        200,
        await remove(body.queueId, body.token ?? ''),
      )
      return true
    }

    if (req.method === 'POST' && url === '/api/clear-stopped') {
      sendJson(req, res, 200, await clearStopped())
      return true
    }

    sendJson(req, res, 404, { error: 'not found' })
    return true
  } catch (error) {
    const status =
      error && typeof error === 'object' && 'status' in error
        ? Number((error as { status: number }).status) || 500
        : 500
    sendJson(
      req,
      res,
      status,
      {
        error: error instanceof Error ? error.message : 'server error',
        editLock:
          error instanceof EditLockConflictError ? error.editLock : undefined,
      },
      error,
    )
    return true
  }
}
