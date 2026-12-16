import { createServer } from 'node:http'
import { apiToken, handleApi } from './http.ts'
import { jenkinsLogUrl } from './jenkins.ts'
import { logger } from './logger.ts'
import { dbInfo, init, tick } from './queue.ts'

const PORT = Number(process.env.PORT ?? 3001)
const TICK_MS = Number(process.env.QUEUE_TICK_MS ?? 1000)
const HOST = (process.env.HOST ?? '127.0.0.1').trim() || '127.0.0.1'

function isLoopback(host: string): boolean {
  return (
    host === '127.0.0.1' ||
    host === '::1' ||
    host === 'localhost'
  )
}

if (!isLoopback(HOST) && !apiToken()) {
  logger.error(
    { host: HOST },
    'refusing to listen without QUEUE_API_TOKEN. Bind 127.0.0.1 or set a token.',
  )
  process.exit(1)
}

const storeOpened = await init()
const info = dbInfo()

const server = createServer(async (req, res) => {
  const handled = await handleApi(req, res)
  if (!handled) {
    res.statusCode = 404
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify({ error: 'not found' }))
    logger.info(
      { method: req.method, path: req.url?.split('?')[0] ?? '', status: 404 },
      'request',
    )
  }
})

const timer = setInterval(() => {
  void tick().catch((error) => {
    logger.error({ err: error }, 'tick failed')
  })
}, TICK_MS)
timer.unref?.()

server.listen(PORT, HOST, () => {
  logger.info(
    {
      host: HOST,
      port: PORT,
      auth: apiToken() ? 'token' : 'loopback',
      store: info.kind,
      path: storeOpened,
      jenkins: jenkinsLogUrl(),
      tickMs: TICK_MS,
    },
    'listening',
  )
})
