import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test } from 'node:test'

process.env.QUEUE_DB_PATH = join(
  mkdtempSync(join(tmpdir(), 'qd-reset-')),
  'queuedash.sqlite',
)
process.env.JENKINS_URL = 'http://jenkins.test'
process.env.JENKINS_TRIGGER = '1'
delete process.env.JENKINS_CAPACITY
process.env.QUEUE_RUN_MS = '3600000'
process.env.QUEUE_START_WAIT_MS = '3600000'

const agents = {
  computer: [
    {
      displayName: 'node1',
      offline: false,
      numExecutors: 2,
      assignedLabels: [{ name: 'node1' }, { name: 'pr' }],
    },
  ],
}

globalThis.fetch = (async (input: Parameters<typeof fetch>[0]) => {
  const url = String(input)
  if (url.includes('/computer/api/json')) {
    return new Response(JSON.stringify(agents), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })
  }
  return new Response('down', { status: 500 })
}) as typeof fetch

const queue = await import('./queue.ts')

type Row = {
  queueId: string
  status: string
  assignedNodeId?: string
}

void describe('reset', () => {
  void test('claims the next row after a failed trigger backed off the reused id', async () => {
    await queue.init()
    await queue.enqueue('build', ['pr'])
    await queue.tick()

    let released = false
    for (let i = 0; i < 50; i++) {
      const state = await queue.getState()
      const row = state.queue[0] as Row | undefined
      if (row && row.status === 'queued' && !row.assignedNodeId) {
        released = true
        break
      }
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    assert.equal(released, true)

    await queue.reset()
    await queue.enqueue('build', ['pr'])
    const after = await queue.tick()
    const row = after.queue[0] as Row | undefined
    assert.ok(row)
    assert.equal(row.assignedNodeId, 'jenkins-node1')
  })
})
