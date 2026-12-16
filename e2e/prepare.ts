import { mkdtempSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer()
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      if (!address || typeof address === 'string') {
        reject(new Error('no free port'))
        return
      }
      const { port } = address
      server.close(() => resolve(port))
    })
    server.on('error', reject)
  })
}

const apiPort = await freePort()
const uiPort = await freePort()
const dbPath = path.join(mkdtempSync(path.join(tmpdir(), 'queuedash-e2e-')), 'queuedash.sqlite')
const runtimePath = path.join(process.cwd(), 'e2e', 'runtime.json')

writeFileSync(
  runtimePath,
  JSON.stringify({ apiPort, uiPort, dbPath, claimerPid: 0 }),
)
