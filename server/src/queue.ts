import {
  FALLBACK_NODES,
  nodeHasAllLabels,
  type DevOpsMetrics,
  type EditEnterResult,
  type EditLock,
  type JobQueue,
  type KnownJob,
  type MetricsPoint,
  type QueueItem,
  type QueueState,
  type Node,
  type NodeView,
} from './catalog.ts'
import {
  fetchJenkinsNodes,
  jenkinsConfigured,
  triggerJenkinsBuild,
  watchTriggeredBuild,
} from './jenkins.ts'
import {
  clearStore,
  loadState,
  openStore,
  saveState,
  storeLabel,
  type PersistedLock,
  type PersistedMetrics,
} from './store.ts'

export const RUN_MS = Number(process.env.QUEUE_RUN_MS ?? 12_000)
const START_WAIT_MS = Number(process.env.QUEUE_START_WAIT_MS ?? 180_000)
const TRIGGER_BACKOFF_MS = 30_000
export const EDIT_LOCK_TTL_MS = 3 * 60 * 1000
const METRICS_HISTORY_MAX = 90

const triggerBackoff = new Map<string, number>()

let previousClaimUpdate: Promise<unknown> = Promise.resolve()

function oneAtATime<T>(fn: () => Promise<T>): Promise<T> {
  const run = previousClaimUpdate.then(fn, fn)
  previousClaimUpdate = run.then(
    () => undefined,
    () => undefined,
  )
  return run
}

function mockCapacity(): boolean {
  return process.env.JENKINS_CAPACITY === '0'
}

async function loadCapacityNodes(): Promise<{ nodes: Array<Node>; mock: boolean }> {
  if (mockCapacity()) {
    return { nodes: FALLBACK_NODES.map(cloneNode), mock: true }
  }
  if (!jenkinsConfigured()) {return { nodes: [], mock: false }}
  const live = await fetchJenkinsNodes()
  if (!live) {return { nodes: [], mock: false }}
  return { nodes: live, mock: false }
}

function jenkinsOwnsRun(): boolean {
  return (
    jenkinsConfigured() &&
    !usingMockNodes &&
    process.env.JENKINS_TRIGGER !== '0'
  )
}

function holdsExecutor(item: QueueItem): boolean {
  return item.status === 'starting' || item.status === 'running'
}

type InternalLock = PersistedLock

let committed: Array<QueueItem> = []
let draft: Array<QueueItem> | null = null
let snapshot: Array<QueueItem> | null = null
let paused = false
let editing = false
let lock: InternalLock | null = null
let runnerNote =
  'Waiting for REST enqueues. A row runs when a node has every label and a free executor.'
let seq = 0
let lockSeq = 0
let capacityNodes: Array<Node> = mockCapacity()
  ? FALLBACK_NODES.map(cloneNode)
  : []
let usingMockNodes = mockCapacity()
let persistEnabled = false
let metricsState: PersistedMetrics = emptyMetrics()
let knownJobs: Array<KnownJob> = []

function emptyMetrics(): PersistedMetrics {
  return {
    enqueued: 0,
    triggered: 0,
    triggeredByJob: {},
    history: [],
  }
}

function cloneNode(s: Node): Node {
  return { ...s, labels: [...s.labels] }
}

function cloneKnown(jobs: Array<KnownJob>): Array<KnownJob> {
  return jobs.map((j) => ({ name: j.name, labels: [...j.labels] }))
}

function rememberJob(name: string, labels: Array<string>): void {
  const idx = knownJobs.findIndex((j) => j.name === name)
  if (idx >= 0) {
    knownJobs[idx] = { name, labels: [...labels] }
  } else {
    knownJobs = [...knownJobs, { name, labels: [...labels] }].sort((a, b) =>
      a.name.localeCompare(b.name),
    )
  }
}

async function persist(): Promise<void> {
  if (!persistEnabled) {return}
  saveState({
    committed: cloneItems(committed),
    draft: draft ? cloneItems(draft) : null,
    snapshot: snapshot ? cloneItems(snapshot) : null,
    lock,
    paused,
    editing,
    runnerNote,
    seq,
    lockSeq,
    metrics: {
      ...metricsState,
      triggeredByJob: { ...metricsState.triggeredByJob },
      history: metricsState.history.slice(-METRICS_HISTORY_MAX),
    },
    knownJobs: cloneKnown(knownJobs),
  })
}

export async function init(): Promise<string> {
  const opened = openStore()
  const loaded = loadState()
  committed = cloneItems(loaded.committed)
  draft = loaded.draft ? cloneItems(loaded.draft) : null
  snapshot = loaded.snapshot ? cloneItems(loaded.snapshot) : null
  lock = loaded.lock
  paused = loaded.paused
  editing = loaded.editing
  runnerNote = loaded.runnerNote
  seq = loaded.seq
  lockSeq = loaded.lockSeq
  metricsState = {
    ...loaded.metrics,
    triggeredByJob: { ...loaded.metrics.triggeredByJob },
    history: [...loaded.metrics.history],
  }
  knownJobs = cloneKnown(loaded.knownJobs)
  persistEnabled = true
  await expireLockIfNeeded()
  await persist()
  return opened
}

type DbInfo = {
  kind: 'sqlite'
  label: string
}

export function dbInfo(): DbInfo {
  return { kind: 'sqlite', label: storeLabel() }
}

function nextQueueId(): string {
  seq += 1
  return `q-${seq}`
}

function nextLockToken(): string {
  lockSeq += 1
  return `lk-${lockSeq}-${Date.now().toString(36)}`
}

function cloneItems(items: Array<QueueItem>): Array<QueueItem> {
  return items.map((item) => ({
    ...item,
    labels: [...item.labels],
    params: item.params ? { ...item.params } : undefined,
  }))
}

function restoreCommittedKeepingArrivals(): void {
  if (snapshot) {
    const priorIds = new Set(snapshot.map((item) => item.queueId))
    const arrived = committed.filter((item) => !priorIds.has(item.queueId))
    committed = [...cloneItems(snapshot), ...cloneItems(arrived)]
  }
  draft = null
  snapshot = null
}

export function normalizeQueueParams(raw: unknown): Record<string, string> | undefined {
  if (raw == null) {return undefined}
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('params must be an object of strings')
  }
  const params: Record<string, string> = {}
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value !== 'string') {throw new Error('params values must be strings')}
    params[key] = value
  }
  return Object.keys(params).length > 0 ? params : undefined
}

function working(): Array<QueueItem> {
  return draft ?? committed
}

function setWorking(next: Array<QueueItem>) {
  if (editing) {draft = next}
  else {committed = next}
}

function assertEditing(action: string) {
  if (!editing) {
    throw new Error(`${action} is allowed only while editing. Claims stay paused.`)
  }
}

function normalizeLabels(labels: Array<string>): Array<string> {
  const out: Array<string> = []
  const seen = new Set<string>()
  for (const raw of labels) {
    const label = raw.trim()
    if (!label || seen.has(label)) {continue}
    seen.add(label)
    out.push(label)
  }
  return out
}

function buildNodeViews(queue: Array<QueueItem>): Array<NodeView> {
  const running = queue.filter((item) => holdsExecutor(item))
  return capacityNodes.map((node) => {
    const runningQueueIds = running.flatMap((item) =>
      item.assignedNodeId === node.id ? [item.queueId] : [],
    )
    const busy = runningQueueIds.length
    return {
      ...node,
      labels: [...node.labels],
      busy,
      free: Math.max(0, node.executors - busy),
      runningQueueIds,
    }
  })
}

export function buildJobQueues(queue: Array<QueueItem>): Array<JobQueue> {
  const byName = new Map<string, Array<QueueItem>>()
  for (const item of queue) {
    const list = byName.get(item.name) ?? []
    list.push(item)
    byName.set(item.name, list)
  }
  return knownJobs.map((job) => ({
    name: job.name,
    labels: [...job.labels],
    items: cloneItems(byName.get(job.name) ?? []),
  }))
}

function pickFreeNode(
  nodes: Array<NodeView>,
  required: Array<string>,
  reserved: Map<string, number>,
): NodeView | null {
  for (const node of nodes) {
    if (!nodeHasAllLabels(node.labels, required)) {continue}
    const usedExtra = reserved.get(node.id) ?? 0
    if (node.free - usedExtra > 0) {return node}
  }
  return null
}

function publicLock(): EditLock | null {
  if (!lock) {return null}
  return {
    holderName: lock.holderName,
    acquiredAt: new Date(lock.acquiredAt).toISOString(),
    expiresAt: new Date(lock.expiresAt).toISOString(),
  }
}

function computeNeedMoreNodes(queue: Array<QueueItem>, nodes: Array<NodeView>): boolean {
  const reserved = new Map<string, number>()
  for (const item of queue) {
    if (item.status !== 'queued') {continue}
    const node = pickFreeNode(nodes, item.labels, reserved)
    if (!node) {return true}
    reserved.set(node.id, (reserved.get(node.id) ?? 0) + 1)
  }
  return false
}

function buildMetrics(queue: Array<QueueItem>): DevOpsMetrics {
  const nodes = buildNodeViews(queue)
  const jobs = buildJobQueues(queue)
  const queued = queue.filter((i) => i.status === 'queued').length
  const running = queue.filter((i) => i.status === 'running').length
  const nodesInUse = nodes.filter((s) => s.busy > 0).length
  const executorsBusy = nodes.reduce((n, s) => n + s.busy, 0)
  const executorsTotal = nodes.reduce((n, s) => n + s.executors, 0)

  return {
    history: metricsState.history.slice(-METRICS_HISTORY_MAX),
    totals: {
      enqueued: metricsState.enqueued,
      triggered: metricsState.triggered,
    },
    current: {
      queued,
      running,
      nodesInUse,
      nodesTotal: nodes.length,
      executorsBusy,
      executorsTotal,
      needMoreNodes: computeNeedMoreNodes(queue, nodes),
    },
    byJob: jobs.map((job) => ({
      name: job.name,
      queued: job.items.filter((i) => i.status === 'queued').length,
      running: job.items.filter((i) => i.status === 'running').length,
      triggered: metricsState.triggeredByJob[job.name] ?? 0,
    })),
  }
}

function recordMetricsSample(queue: Array<QueueItem>): void {
  const m = buildMetrics(queue)
  const point: MetricsPoint = {
    at: Date.now(),
    queued: m.current.queued,
    triggered: metricsState.triggered,
    nodesInUse: m.current.nodesInUse,
    nodesTotal: m.current.nodesTotal,
    executorsBusy: m.current.executorsBusy,
    executorsTotal: m.current.executorsTotal,
  }
  const hist = metricsState.history
  const last = hist.at(-1)
  if (
    last &&
    point.at - last.at < 5000 &&
    last.queued === point.queued &&
    last.triggered === point.triggered &&
    last.executorsBusy === point.executorsBusy
  ) {
    return
  }
  metricsState.history = [...hist, point].slice(-METRICS_HISTORY_MAX)
}

async function expireLockIfNeeded(): Promise<void> {
  if (!lock) {return}
  if (Date.now() < lock.expiresAt) {return}

  const name = lock.holderName
  lock = null
  if (editing) {
    restoreCommittedKeepingArrivals()
    editing = false
    paused = false
  }
  runnerNote = `Edit lock for ${name} timed out. Changes discarded. Scheduler resumed.`
  await persist()
}

async function requireLockToken(token: string | undefined): Promise<void> {
  await expireLockIfNeeded()
  if (!editing || !lock) {
    throw new Error('No active edit lock.')
  }
  if (!token || token !== lock.token) {
    throw Object.assign(
      new Error(`${lock.holderName} is already modifying the list`),
      { status: 409 },
    )
  }
  lock.expiresAt = Date.now() + EDIT_LOCK_TTL_MS
  await persist()
}

export class EditLockConflictError extends Error {
  status = 409
  editLock: EditLock | null

  constructor(message: string, editLock: EditLock | null) {
    super(message)
    this.name = 'EditLockConflictError'
    this.editLock = editLock
  }
}

export async function getState(): Promise<QueueState> {
  await expireLockIfNeeded()
  const queue = cloneItems(working())
  const capacitySource = editing ? committed : working()
  return {
    jobs: buildJobQueues(queue),
    queue,
    nodes: buildNodeViews(capacitySource),
    metrics: buildMetrics(capacitySource),
    paused,
    editing,
    editLock: publicLock(),
    runnerNote,
    usingMockNodes,
  }
}

export async function reset(): Promise<QueueState> {
  committed = []
  draft = null
  snapshot = null
  paused = false
  editing = false
  lock = null
  seq = 0
  lockSeq = 0
  triggerBackoff.clear()
  metricsState = emptyMetrics()
  knownJobs = []
  runnerNote = 'Queue empty. Scheduler is running.'
  if (persistEnabled) {
    clearStore()
  }
  await persist()
  return getState()
}

export async function enterEdit(name: string): Promise<EditEnterResult> {
  await expireLockIfNeeded()
  const trimmed = name.trim()
  if (!trimmed) {throw new Error('Name required to edit the queue.')}

  if (lock && lock.holderName !== trimmed) {
    throw new EditLockConflictError(
      `${lock.holderName} is already modifying the list`,
      publicLock(),
    )
  }

  if (lock && lock.holderName === trimmed && editing) {
    lock.expiresAt = Date.now() + EDIT_LOCK_TTL_MS
    await persist()
    return { ...(await getState()), lockToken: lock.token }
  }

  const now = Date.now()
  lock = {
    holderName: trimmed,
    token: nextLockToken(),
    acquiredAt: now,
    expiresAt: now + EDIT_LOCK_TTL_MS,
  }
  snapshot = cloneItems(committed)
  draft = cloneItems(committed)
  editing = true
  paused = true
  runnerNote = `Paused. ${trimmed} is editing. Runs already started can finish. No new claims.`
  await persist()
  return { ...(await getState()), lockToken: lock.token }
}

export async function forceEnterEdit(name: string): Promise<EditEnterResult> {
  await expireLockIfNeeded()
  const trimmed = name.trim()
  if (!trimmed) {throw new Error('Name required to edit the queue.')}

  if (editing) {
    restoreCommittedKeepingArrivals()
  }

  const now = Date.now()
  lock = {
    holderName: trimmed,
    token: nextLockToken(),
    acquiredAt: now,
    expiresAt: now + EDIT_LOCK_TTL_MS,
  }
  snapshot = cloneItems(committed)
  draft = cloneItems(committed)
  editing = true
  paused = true
  runnerNote = `${trimmed} took the edit lock.`
  await persist()
  return { ...(await getState()), lockToken: lock.token }
}

export async function applyEdit(token: string): Promise<QueueState> {
  await requireLockToken(token)
  if (!editing || draft === null) {return getState()}
  committed = cloneItems(draft)
  draft = null
  snapshot = null
  editing = false
  paused = false
  lock = null
  runnerNote = 'Apply saved the queue. Lock released. Scheduler resumed.'
  await persist()
  return getState()
}

export async function discardEdit(token: string): Promise<QueueState> {
  await requireLockToken(token)
  if (!editing || snapshot === null) {return getState()}
  restoreCommittedKeepingArrivals()
  editing = false
  paused = false
  lock = null
  runnerNote = 'Discard restored the previous order. Lock released. Scheduler resumed.'
  await persist()
  return getState()
}

export async function enqueue(
  name: string,
  labels: Array<string>,
  params?: Record<string, string>,
): Promise<QueueState> {
  await expireLockIfNeeded()
  const trimmed = name.trim()
  if (!trimmed) {throw new Error('name required')}
  const normalized = normalizeLabels(labels)
  if (normalized.length === 0) {throw new Error('labels required')}

  const item: QueueItem = {
    queueId: nextQueueId(),
    name: trimmed,
    labels: normalized,
    params: params && Object.keys(params).length > 0 ? { ...params } : undefined,
    status: 'queued',
    enqueuedAt: new Date().toISOString(),
  }
  rememberJob(trimmed, normalized)
  committed = [...committed, item]
  if (draft) {draft = [...draft, { ...item, labels: [...item.labels] }]}
  metricsState.enqueued += 1
  recordMetricsSample(committed)
  runnerNote = `Enqueued ${trimmed} [${normalized.join(', ')}].`
  await persist()
  return getState()
}

export async function remove(
  queueId: string,
  token: string,
): Promise<QueueState> {
  await requireLockToken(token)
  assertEditing('remove')
  setWorking(working().filter((item) => item.queueId !== queueId))
  await persist()
  return getState()
}

export async function stop(queueId: string): Promise<QueueState> {
  await expireLockIfNeeded()
  setWorking(
    working().map((item) => {
      if (item.queueId !== queueId) {return item}
      if (item.status === 'stopped') {return item}
      return {
        ...item,
        status: 'stopped',
        startedAt: undefined,
        assignedNodeId: undefined,
      }
    }),
  )
  await persist()
  return getState()
}

export async function reorder(
  jobName: string,
  orderedIds: Array<string>,
  token: string,
): Promise<QueueState> {
  await requireLockToken(token)
  assertEditing('reorder')
  const q = working()
  const inJob = (item: QueueItem) =>
    item.name === jobName && !holdsExecutor(item)

  const waiting = q.filter(inJob)
  const byId = new Map(waiting.map((item) => [item.queueId, item]))
  const newWaiting: Array<QueueItem> = []
  for (const id of orderedIds) {
    const item = byId.get(id)
    if (item) {
      newWaiting.push(item)
      byId.delete(id)
    }
  }
  for (const item of byId.values()) {newWaiting.push(item)}

  let wi = 0
  const next = q.map((item) => {
    if (!inJob(item)) {return item}
    return newWaiting[wi++]!
  })
  setWorking(next)
  await persist()
  return getState()
}

export async function clearStopped(): Promise<QueueState> {
  await expireLockIfNeeded()
  setWorking(working().filter((item) => item.status !== 'stopped'))
  await persist()
  return getState()
}

function fireJenkinsTrigger(
  queueId: string,
  jobName: string,
  params?: Record<string, string>,
): void {
  void triggerJenkinsBuild(jobName, params).then((result) =>
    oneAtATime(async () => {
      const item = working().find((row) => row.queueId === queueId)
      if (!item) {return}
      if (result.ok) {
        metricsState.triggered += 1
        metricsState.triggeredByJob[jobName] =
          (metricsState.triggeredByJob[jobName] ?? 0) + 1
        recordMetricsSample(committed)
        setWorking(
          working().map((row) =>
            row.queueId === queueId
              ? { ...row, jenkinsQueueUrl: result.queueUrl }
              : row,
          ),
        )
        runnerNote = `Triggered ${result.jobName}.`
      } else if (item.status !== 'running') {
        triggerBackoff.set(queueId, Date.now() + TRIGGER_BACKOFF_MS)
        setWorking(
          working().map((row) => {
            if (row.queueId !== queueId || row.status === 'running') {return row}
            return {
              ...row,
              status: 'queued' as const,
              startedAt: undefined,
              assignedNodeId: undefined,
              jenkinsQueueUrl: undefined,
              jenkinsBuildNumber: undefined,
            }
          }),
        )
        runnerNote = `Trigger skipped for ${jobName}.`
      }
      await persist()
    }),
  )
}

export function tick(): Promise<QueueState> {
  return oneAtATime(tickUnsynced)
}

async function tickUnsynced(): Promise<QueueState> {
  await expireLockIfNeeded()

  const capacity = await loadCapacityNodes()
  capacityNodes = capacity.nodes
  usingMockNodes = capacity.mock

  const now = Date.now()
  let next = cloneItems(committed)
  const notes: Array<string> = []

  const liveJenkins = jenkinsOwnsRun()
  if (liveJenkins) {
    for (const item of next) {
      if (!item.jenkinsQueueUrl && !item.jenkinsBuildNumber) {continue}
      const watch = await watchTriggeredBuild(
        item.name,
        item.jenkinsQueueUrl,
        item.jenkinsBuildNumber,
      )
      if (watch.phase === 'running') {
        const nowIso = new Date(now).toISOString()
        next = next.map((row) =>
          row.queueId === item.queueId
            ? {
                ...row,
                status: 'running' as const,
                startedAt: row.startedAt ?? nowIso,
                jenkinsBuildNumber: watch.number,
              }
            : row,
        )
      } else if (watch.phase === 'finished') {
        notes.push(`completed ${item.name}`)
        next = next.filter((row) => row.queueId !== item.queueId)
      } else if (watch.number) {
        next = next.map((row) =>
          row.queueId === item.queueId
            ? { ...row, jenkinsBuildNumber: watch.number }
            : row,
        )
      }
    }
  }
  next = next.flatMap((item) => {
    const started = item.startedAt ? Date.parse(item.startedAt) : now
    if (liveJenkins) {
      const waitingOnTrigger =
        item.status === 'starting' &&
        !item.jenkinsQueueUrl &&
        !item.jenkinsBuildNumber
      if (waitingOnTrigger && now - started >= START_WAIT_MS) {
        notes.push(`no Jenkins start for ${item.name}`)
        triggerBackoff.set(item.queueId, now + TRIGGER_BACKOFF_MS)
        return [{
          ...item,
          status: 'queued' as const,
          startedAt: undefined,
          assignedNodeId: undefined,
        }]
      }
      return [item]
    }
    if (item.status === 'running' && now - started >= RUN_MS) {
      notes.push(`completed ${item.name}`)
      return []
    }
    return [item]
  })

  if (paused) {
    committed = next
    if (draft) {
      const stillIds = new Set(next.map((item) => item.queueId))
      draft = draft.filter(
        (item) => !holdsExecutor(item) || stillIds.has(item.queueId),
      )
    }
    runnerNote =
      notes.length > 0
        ? `Paused. ${notes.join('; ')}. No new claims.`
        : lock
          ? `Paused. ${lock.holderName} is modifying the list.`
          : 'Paused. No new claims. Runs already started can finish.'
    recordMetricsSample(committed)
    await persist()
    return getState()
  }

  const reserved = new Map<string, number>()
  let claimed = 0
  let progressed = true
  const jobNames = knownJobs.map((j) => j.name)
  const nodes = buildNodeViews(next)

  while (progressed) {
    progressed = false
    for (const jobName of jobNames) {
      const item = next.find(
        (row) =>
          row.name === jobName &&
          row.status === 'queued' &&
          !row.assignedNodeId,
      )
      if (!item) {continue}
      if ((triggerBackoff.get(item.queueId) ?? 0) > now) {continue}
      const node = pickFreeNode(nodes, item.labels, reserved)
      if (!node) {continue}

      next = next.map((row) =>
        row.queueId === item.queueId
          ? {
              ...row,
              status: liveJenkins ? ('starting' as const) : ('running' as const),
              startedAt: new Date(now).toISOString(),
              assignedNodeId: node.id,
            }
          : row,
      )
      reserved.set(node.id, (reserved.get(node.id) ?? 0) + 1)
      claimed += 1
      notes.push(`claimed ${item.name} on ${node.name}`)
      fireJenkinsTrigger(item.queueId, item.name, item.params)
      progressed = true
      break
    }
  }

  committed = next
  recordMetricsSample(committed)

  if (claimed > 0) {
    const src = usingMockNodes ? 'sample nodes' : 'Jenkins agents'
    runnerNote = `Claimed ${claimed} ${claimed === 1 ? 'job' : 'jobs'} on ${src}.`
  } else if (notes.length > 0) {
    runnerNote = `Completed ${notes.length} run${notes.length === 1 ? '' : 's'}.`
  } else if (!jenkinsConfigured() && !mockCapacity()) {
    const waiting = committed.filter(
      (i) => i.status === 'queued' && !i.assignedNodeId,
    ).length
    runnerNote =
      waiting > 0
        ? `Queued. ${waiting} waiting until JENKINS_URL is set.`
        : 'Scheduler idle. Set JENKINS_URL to claim.'
  } else if (jenkinsConfigured() && !usingMockNodes && capacityNodes.length === 0) {
    const waiting = committed.filter(
      (i) => i.status === 'queued' && !i.assignedNodeId,
    ).length
    runnerNote =
      waiting > 0
        ? `Queued. ${waiting} waiting. Jenkins is unreachable.`
        : 'Scheduler idle. Jenkins is unreachable.'
  } else {
    const waiting = committed.filter(
      (i) => i.status === 'queued' && !i.assignedNodeId,
    ).length
    const starting = committed.filter((i) => i.status === 'starting').length
    const running = committed.filter((i) => i.status === 'running').length
    if (waiting === 0 && running === 0 && starting === 0) {
      runnerNote = 'Scheduler idle. No waiting jobs.'
    } else if (waiting === 0 && running === 0 && starting > 0) {
      runnerNote = `Queued. ${starting} waiting for the Jenkins build to start.`
    } else if (waiting === 0) {
      runnerNote = usingMockNodes
        ? `${running} running on sample nodes.`
        : `${running} running on Jenkins agents.`
    } else {
      const need = computeNeedMoreNodes(committed, buildNodeViews(committed))
      const busy = running + starting
      runnerNote = need
        ? `${waiting} queued, ${busy} running or starting. No free matching executor.`
        : `${waiting} still queued, ${busy} running or starting. Waiting for a free executor.`
    }
  }

  await persist()
  return getState()
}
