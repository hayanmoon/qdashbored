import { spawn, type ChildProcess } from 'node:child_process'
import { readRuntime, repoRoot, spawnClaimer, waitForHealth } from './runtime.ts'

type ViteChild = {
  current?: ChildProcess
}

const runtime = readRuntime()
const claimer = spawnClaimer(runtime)
const viteHolder: ViteChild = {}
let shuttingDown = false

async function shutdown(code: number): Promise<void> {
  if (shuttingDown) {return}
  shuttingDown = true
  const pid = readRuntime().claimerPid
  claimer.kill('SIGTERM')
  viteHolder.current?.kill('SIGTERM')
  if (pid && pid !== claimer.pid) {
    try {
      process.kill(pid, 'SIGTERM')
    } catch {
      // The replacement claimer already exited.
    }
  }
  process.exit(code)
}

process.on('SIGTERM', () => {
  void shutdown(0)
})
process.on('SIGINT', () => {
  void shutdown(0)
})

await waitForHealth(runtime.apiPort)

const vite = spawn(
  process.execPath,
  [
    'node_modules/vite/bin/vite.js',
    '--host',
    '127.0.0.1',
    '--port',
    String(runtime.uiPort),
    '--strictPort',
  ],
  {
    cwd: repoRoot(),
    env: {
      ...process.env,
      VITE_API_PROXY: `http://127.0.0.1:${runtime.apiPort}`,
    },
    stdio: 'inherit',
  },
)
viteHolder.current = vite

vite.on('exit', (code) => {
  if (!shuttingDown) {void shutdown(code ?? 1)}
})
