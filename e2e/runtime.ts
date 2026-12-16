import { spawn, type ChildProcess } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

export type Runtime = {
  apiPort: number
  uiPort: number
  dbPath: string
  claimerPid: number
}

const root = join(import.meta.dirname, '..')

export function repoRoot(): string {
  return root
}

export function runtimePath(): string {
  return process.env.E2E_RUNTIME ?? join(root, 'e2e', 'runtime.json')
}

export function readRuntime(): Runtime {
  return JSON.parse(readFileSync(runtimePath(), 'utf8')) as Runtime
}

export function writeRuntime(runtime: Runtime): void {
  writeFileSync(runtimePath(), JSON.stringify(runtime))
}

function claimerEnv(runtime: Runtime): NodeJS.ProcessEnv {
  const env = { ...process.env }
  delete env.JENKINS_URL
  delete env.QUEUE_API_TOKEN
  env.HOST = '127.0.0.1'
  env.PORT = String(runtime.apiPort)
  env.QUEUE_DB_PATH = runtime.dbPath
  env.JENKINS_CAPACITY = '0'
  env.JENKINS_TRIGGER = '0'
  env.NODE_ENV = 'development'
  return env
}

export function spawnClaimer(runtime: Runtime): ChildProcess {
  mkdirSync(dirname(runtime.dbPath), { recursive: true })
  const child = spawn(process.execPath, ['--import', 'tsx', 'server/src/index.ts'], {
    cwd: root,
    env: claimerEnv(runtime),
    stdio: 'inherit',
  })
  if (!child.pid) {throw new Error('claimer did not start')}
  writeRuntime({ ...runtime, claimerPid: child.pid })
  return child
}

export async function waitForHealth(port: number, timeoutMs = 15_000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  let last = 'no response'
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/health`)
      const text = await res.text()
      last = `${res.status} ${text}`
      if (res.ok) {
        const body = JSON.parse(text) as { ok?: boolean; store?: string }
        if (body.ok === true && body.store === 'sqlite') {return}
      }
    } catch (error) {
      last = error instanceof Error ? error.message : String(error)
    }
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  throw new Error(`claimer health was not ready: ${last}`)
}

async function waitForHealthDown(port: number): Promise<void> {
  const deadline = Date.now() + 8000
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/health`)
      if (!res.ok) {return}
    } catch {
      return
    }
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  throw new Error('claimer still answered /api/health')
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

export async function stopClaimer(): Promise<void> {
  const runtime = readRuntime()
  if (runtime.claimerPid) {
    try {
      process.kill(runtime.claimerPid, 'SIGTERM')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ESRCH') {
        throw error
      }
    }
  }
  const deadline = Date.now() + 5000
  while (runtime.claimerPid && alive(runtime.claimerPid) && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  if (runtime.claimerPid && alive(runtime.claimerPid)) {
    try {
      process.kill(runtime.claimerPid, 'SIGKILL')
    } catch {
      // The process exited between the check and the signal.
    }
  }
  await waitForHealthDown(runtime.apiPort)
}

export async function startClaimer(): Promise<void> {
  const child = spawnClaimer(readRuntime())
  child.unref()
  await waitForHealth(readRuntime().apiPort)
}
