import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import type { QueueState } from '../types.ts'
import { fetchState } from './api.ts'

const originalFetch = globalThis.fetch

afterEach(() => {
  globalThis.fetch = originalFetch
})

function liveState(runnerNote: string): QueueState {
  return {
    jobs: [{ name: 'from-claimer', labels: ['pr'], items: [] }],
    queue: [],
    nodes: [],
    metrics: {
      history: [],
      totals: { enqueued: 0, triggered: 0 },
      current: {
        queued: 0,
        running: 0,
        nodesInUse: 0,
        nodesTotal: 0,
        executorsBusy: 0,
        executorsTotal: 0,
        needMoreNodes: false,
      },
      byJob: [],
    },
    paused: false,
    editing: false,
    editLock: null,
    runnerNote,
    usingMockNodes: true,
  }
}

function jsonResponse(body: QueueState, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

void test('fetch state recovers from a thrown fetch', async () => {
  let url = ''
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    url = String(input)
    throw new TypeError('Failed to fetch')
  }) as typeof fetch

  await assert.rejects(fetchState(), TypeError)
  assert.match(url, /\/api\/state$/)
})

void test('fetch state recovers the next live state after a thrown fetch', async () => {
  let calls = 0
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    assert.match(String(input), /\/api\/state$/)
    calls += 1
    if (calls === 1) {throw new TypeError('Failed to fetch')}
    return jsonResponse(liveState('live-after-network-error'))
  }) as typeof fetch

  await assert.rejects(fetchState(), TypeError)
  const state = await fetchState()
  assert.equal(calls, 2)
  assert.equal(state.runnerNote, 'live-after-network-error')
  assert.equal(state.jobs[0]?.name, 'from-claimer')
})

void test('fetch state recovers from a 503', async () => {
  let url = ''
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    url = String(input)
    return new Response('unavailable', { status: 503 })
  }) as typeof fetch

  await assert.rejects(fetchState(), Error)
  assert.match(url, /\/api\/state$/)
})

void test('fetch state recovers the next live state after a 503', async () => {
  let calls = 0
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    assert.match(String(input), /\/api\/state$/)
    calls += 1
    if (calls === 1) {return new Response('unavailable', { status: 503 })}
    return jsonResponse(liveState('live-after-http-error'))
  }) as typeof fetch

  await assert.rejects(fetchState(), Error)
  const state = await fetchState()
  assert.equal(calls, 2)
  assert.equal(state.runnerNote, 'live-after-http-error')
  assert.equal(state.jobs[0]?.name, 'from-claimer')
})
