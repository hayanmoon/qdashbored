import { mkdtempSync, rmSync } from 'node:fs'
import { test } from 'node:test'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dbPath = join(
  mkdtempSync(join(tmpdir(), 'queuedash-claim-')),
  'queuedash.sqlite',
)
process.env.QUEUE_DB_PATH = dbPath
process.env.JENKINS_CAPACITY = '0'
process.env.JENKINS_TRIGGER = '0'
process.env.QUEUE_RUN_MS = '3600000'
process.env.QUEUE_START_WAIT_MS = '3600000'
delete process.env.JENKINS_URL

type Item = {
  queueId: string
  name: string
  labels: Array<string>
  status: string
  assignedNodeId?: string
}

type Node = {
  id: string
  name: string
  labels: Array<string>
  executors: number
}

type State = {
  queue: Array<Item>
  paused: boolean
  editing: boolean
}

type Kind = { job: string; labels: Array<string> }

const jobs = ['build', 'scan-job']
const labelSets: Array<Array<string>> = [
  ['pr'],
  ['build'],
  ['scan'],
  ['pr', 'build'],
  ['pr', 'scan'],
  ['build', 'scan'],
  ['pr', 'build', 'scan'],
  ['nope'],
]

const kinds: Array<Kind> = []
for (const job of jobs) {
  for (const labels of labelSets) {kinds.push({ job, labels })}
}

function everyLabelPresent(nodeLabels: Array<string>, required: Array<string>): boolean {
  return required.every((label) => nodeLabels.includes(label))
}

function onNode(item: Item): boolean {
  return item.status === 'starting' || item.status === 'running'
}

function describe(item: Item): string {
  const where = item.assignedNodeId ? ` ${item.assignedNodeId}` : ''
  return `${item.queueId} ${item.name} [${item.labels.join(', ')}] ${item.status}${where}`
}

function fail(message: string, state: State): never {
  const lines = state.queue.map((item) => `  ${describe(item)}`).join('\n')
  throw new Error(
    `FAIL ${message}\nqueue:\n${lines || '  (empty)'}\npaused=${state.paused} editing=${state.editing}`,
  )
}

function assertSafety(state: State, nodes: Array<Node>, scenario: string): void {
  const byId = new Map(nodes.map((node) => [node.id, node]))

  for (const item of state.queue) {
    if (
      (item.status === 'running' || item.status === 'starting') &&
      !item.assignedNodeId
    ) {
      fail(
        `${item.queueId} is ${item.status} without a node after ${scenario}`,
        state,
      )
    }
    if (!item.assignedNodeId) {continue}
    if (!onNode(item)) {continue}
    const node = byId.get(item.assignedNodeId)
    if (!node) {
      fail(
        `${describe(item)} names unknown node ${item.assignedNodeId} after ${scenario}`,
        state,
      )
    }
    if (!everyLabelPresent(node.labels, item.labels)) {
      fail(
        `labels: ${describe(item)} is on ${node.id} (labels ${node.labels.join(', ')}) after ${scenario}`,
        state,
      )
    }
  }

  for (const node of nodes) {
    const holders = state.queue.filter(
      (item) => onNode(item) && item.assignedNodeId === node.id,
    )
    if (holders.length > node.executors) {
      fail(
        `capacity: ${node.id} has ${holders.length} holders and ${node.executors} executors after ${scenario}`,
        state,
      )
    }
  }

  const byJob = new Map<string, Array<Item>>()
  for (const item of state.queue) {
    const list = byJob.get(item.name) ?? []
    list.push(item)
    byJob.set(item.name, list)
  }
  for (const [name, items] of byJob) {
    let earlierWaiting = false
    let earlierId = ''
    for (const item of items) {
      const waiting = item.status === 'queued' && !item.assignedNodeId
      if (waiting) {
        if (!earlierWaiting) {earlierId = item.queueId}
        earlierWaiting = true
        continue
      }
      if (onNode(item) && earlierWaiting) {
        fail(
          `queue order: ${name} ${item.queueId} is on a node while earlier ${earlierId} is still queued unassigned after ${scenario}`,
          state,
        )
      }
    }
  }
}

function scenarioOf(seq: Array<Kind>): string {
  if (seq.length === 0) {return 'tick on an empty queue'}
  return seq
    .map((item) => `${item.job} [${item.labels.join(', ')}]`)
    .join(' then ')
}

const queue = await import('./queue.ts')
const { FALLBACK_NODES } = await import('./catalog.ts')
const nodes = FALLBACK_NODES

void test('claimer safety', async (t) => {
const started = Date.now()
await queue.init()

function holdersOf(state: State): string {
  return state.queue
    .filter((item) => onNode(item))
    .map((item) => item.queueId)
    .join(',')
}

async function ticksUntilStable(scenario: string): Promise<State> {
  let state = (await queue.tick()) as State
  assertSafety(state, nodes, scenario)
  for (let n = 0; n < 8; n++) {
    const before = holdersOf(state)
    state = (await queue.tick()) as State
    assertSafety(state, nodes, `${scenario} (follow-up tick)`)
    if (holdersOf(state) === before) {return state}
  }
  fail(`claims did not stabilize after ${scenario}`, state)
}

async function expectOneClaim(label: string): Promise<void> {
  await queue.reset()
  await queue.enqueue('build', ['pr'])
  const state = (await queue.tick()) as State & { runnerNote?: string }
  const item = state.queue.find((row) => row.queueId === 'q-1')
  if (item?.assignedNodeId !== 'node1' || item.status !== 'running') {
    fail(
      `${label}: build [pr] should be running on node1 (note=${state.runnerNote ?? ''})`,
      state,
    )
  }
  await ticksUntilStable(`${label} drain`)
}

await expectOneClaim('start')

await queue.reset()
for (let n = 0; n < 5; n++) {await queue.enqueue('build', ['pr'])}
const oneTick = (await queue.tick()) as State
const probeHolding = oneTick.queue.filter((item) => onNode(item)).length
const probeWaiting = oneTick.queue.filter(
  (item) => item.status === 'queued' && !item.assignedNodeId,
).length
assertSafety(oneTick, nodes, 'one tick of five build [pr]')
if (probeHolding !== 5 || probeWaiting !== 0) {
  fail(
    `one tick of five build [pr] held ${probeHolding} and left ${probeWaiting} unassigned; node1, node2, and node4 have six free pr executors`,
    oneTick,
  )
}
await ticksUntilStable('five build [pr] drain')

let cases = 0
const maxDepth = 3
for (let depth = 0; depth <= maxDepth; depth++) {
  const total = depth === 0 ? 1 : kinds.length ** depth
  for (let i = 0; i < total; i++) {
    const seq: Array<Kind> = []
    let x = i
    for (let d = 0; d < depth; d++) {
      seq.push(kinds[x % kinds.length]!)
      x = Math.floor(x / kinds.length)
    }
    await queue.reset()
    for (const item of seq) {
      await queue.enqueue(item.job, item.labels)
    }
    await ticksUntilStable(scenarioOf(seq))
    cases += 1
  }
}

await queue.reset()
await queue.enqueue('build', ['pr', 'build', 'scan'])
await queue.enqueue('build', ['pr', 'build', 'scan'])
const paused = (await queue.enterEdit('Ada')) as State
if (!paused.paused || !paused.editing) {
  fail('enterEdit did not pause the scheduler', paused)
}
const whilePaused = (await queue.tick()) as State
if (whilePaused.queue.some((item) => onNode(item))) {
  fail(
    'tick assigned a row while the edit lock had the scheduler paused',
    whilePaused,
  )
}
assertSafety(whilePaused, nodes, 'tick during edit lock')
cases += 1

await queue.reset()
await queue.enqueue('build', ['pr', 'build', 'scan'])
await queue.enqueue('build', ['pr', 'build', 'scan'])
await queue.enqueue('build', ['pr', 'build', 'scan'])
const entered = await queue.enterEdit('Ada')
await queue.reorder('build', ['q-3', 'q-2', 'q-1'], entered.lockToken)
const reordered = (await queue.tick()) as State
if (reordered.queue.some((item) => onNode(item))) {
  fail('tick assigned a row while reorder still held the edit lock', reordered)
}
await queue.applyEdit(entered.lockToken)
const afterReorder = await ticksUntilStable(
  'ticks after reversing build to q-3 q-2 q-1',
)
const holding = afterReorder.queue.filter((item) => onNode(item)).map((item) => item.queueId)
const waiting = afterReorder.queue
  .filter((item) => item.status === 'queued' && !item.assignedNodeId)
  .map((item) => item.queueId)
if (holding.join(',') !== 'q-3,q-2' || waiting.join(',') !== 'q-1') {
  fail(
    `queue order: reversed FIFO should hold q-3 and q-2 and leave q-1 queued, saw holding ${holding.join(',') || '(none)'} waiting ${waiting.join(',') || '(none)'}`,
    afterReorder,
  )
}
cases += 1

await queue.reset()
await queue.enqueue('build', ['pr'])
await queue.enqueue('build', ['pr'])
const twoHolders = (await queue.tick()) as State
assertSafety(twoHolders, nodes, 'two build [pr] in one tick')
const node1 = nodes.find((node) => node.id === 'node1')
const node1Holders = twoHolders.queue.filter(
  (item) => onNode(item) && item.assignedNodeId === 'node1',
)
if (!node1 || node1.executors !== 2 || node1Holders.length !== 2) {
  fail(
    `capacity fill: node1 has ${node1?.executors ?? 0} executors but took ${node1Holders.length} holders in one tick`,
    twoHolders,
  )
}
const twoWaiting = twoHolders.queue.filter(
  (item) => item.status === 'queued' && !item.assignedNodeId,
)
if (twoWaiting.length !== 0) {
  fail(
    `capacity fill: node1 had two free executors and left ${twoWaiting.map((item) => item.queueId).join(', ')} queued`,
    twoHolders,
  )
}
await ticksUntilStable('two build [pr] drain')
cases += 1

await expectOneClaim('end')

const elapsed = Date.now() - started
t.diagnostic(
  `ok cases=${cases} depth<=${maxDepth} kinds=${kinds.length} nodes=${nodes.length} ms=${elapsed}`,
)
t.diagnostic(
  `observe five build [pr] one tick: holding=${probeHolding} queuedUnassigned=${probeWaiting}`,
)
t.diagnostic(`db=${dbPath}`)

rmSync(join(dbPath, '..'), { recursive: true, force: true })
})
