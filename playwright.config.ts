import { readFileSync } from 'node:fs'
import path from 'node:path'
import { defineConfig } from '@playwright/test'

const runtimePath = path.join(process.cwd(), 'e2e', 'runtime.json')
const runtime = JSON.parse(readFileSync(runtimePath, 'utf8')) as {
  apiPort: number
  uiPort: number
  dbPath: string
}

export default defineConfig({
  testDir: 'e2e',
  retries: 0,
  workers: 1,
  fullyParallel: false,
  timeout: 30_000,
  expect: { timeout: 10_000 },
  webServer: {
    command: 'node --import tsx e2e/serve.ts',
    url: `http://127.0.0.1:${runtime.uiPort}/`,
    reuseExistingServer: false,
    timeout: 60_000,
    env: {
      E2E_API_PORT: String(runtime.apiPort),
      E2E_UI_PORT: String(runtime.uiPort),
      E2E_DB_PATH: runtime.dbPath,
      E2E_RUNTIME: runtimePath,
    },
  },
  use: {
    baseURL: `http://127.0.0.1:${runtime.uiPort}/`,
    channel: 'chrome',
  },
})
