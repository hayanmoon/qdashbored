import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

process.env.JENKINS_CAPACITY = '0'
process.env.JENKINS_TRIGGER = '0'
process.env.QUEUE_RUN_MS = '3600000'
process.env.QUEUE_START_WAIT_MS = '3600000'
delete process.env.JENKINS_URL
delete process.env.QUEUE_DB_PATH

const queue = await import('./queue.ts')

type State = {
  queue: Array<{ queueId: string }>
  editing: boolean
  paused: boolean
  runnerNote: string
}

function ids(state: State): Array<string> {
  return state.queue.map((item) => item.queueId)
}

async function threeThenLock(): Promise<{ lockToken: string }> {
  await queue.reset()
  await queue.enqueue('build', ['pr'])
  await queue.enqueue('build', ['pr'])
  await queue.enqueue('build', ['pr'])
  return queue.enterEdit('Ada')
}

void describe('enqueue during edit lock', { concurrency: 1 }, () => {
  void test('discard keeps arrivals and drops the editor reorder', async () => {
    const entered = await threeThenLock()
    await queue.enqueue('build', ['pr'])
    await queue.enqueue('build', ['pr'])
    await queue.reorder(
      'build',
      ['q-3', 'q-2', 'q-1', 'q-4', 'q-5'],
      entered.lockToken,
    )
    const after = (await queue.discardEdit(entered.lockToken)) as State
    assert.deepEqual(ids(after), ['q-1', 'q-2', 'q-3', 'q-4', 'q-5'])
    assert.equal(after.editing, false)
    assert.equal(after.paused, false)
  })

  void test('discard still restores order when nothing arrived', async () => {
    const entered = await threeThenLock()
    await queue.reorder('build', ['q-3', 'q-2', 'q-1'], entered.lockToken)
    const after = (await queue.discardEdit(entered.lockToken)) as State
    assert.deepEqual(ids(after), ['q-1', 'q-2', 'q-3'])
  })

  void test('expiry keeps a REST enqueue that arrived during the lock', async () => {
    const realNow = Date.now
    let now = realNow()
    Date.now = () => now
    try {
      const entered = await threeThenLock()
      await queue.enqueue('build', ['pr'])
      now += queue.EDIT_LOCK_TTL_MS + 1
      const after = (await queue.getState()) as State
      assert.deepEqual(ids(after), ['q-1', 'q-2', 'q-3', 'q-4'])
      assert.equal(after.editing, false)
      assert.equal(after.paused, false)
      assert.match(after.runnerNote, /timed out/)
      await assert.rejects(() => queue.discardEdit(entered.lockToken))
    } finally {
      Date.now = realNow
    }
  })

  void test('apply keeps the draft order and the mid-lock enqueue', async () => {
    const entered = await threeThenLock()
    await queue.enqueue('build', ['pr'])
    await queue.reorder(
      'build',
      ['q-3', 'q-2', 'q-1', 'q-4'],
      entered.lockToken,
    )
    const after = (await queue.applyEdit(entered.lockToken)) as State
    assert.deepEqual(ids(after), ['q-3', 'q-2', 'q-1', 'q-4'])
    assert.equal(after.editing, false)
  })

  void test('force takeover keeps a REST enqueue from the lock it replaces', async () => {
    await threeThenLock()
    await queue.enqueue('build', ['pr'])
    const taken = await queue.forceEnterEdit('Bob')
    assert.deepEqual(ids(taken as State), ['q-1', 'q-2', 'q-3', 'q-4'])
    const after = (await queue.discardEdit(taken.lockToken)) as State
    assert.deepEqual(ids(after), ['q-1', 'q-2', 'q-3', 'q-4'])
  })
})
