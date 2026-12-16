import { mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { KnownJob, QueueItem } from './catalog.ts'
import { logger } from './logger.ts'

export type PersistedLock = {
  holderName: string
  token: string
  acquiredAt: number
  expiresAt: number
}

export type PersistedMetrics = {
  enqueued: number
  triggered: number
  triggeredByJob: Record<string, number>
  history: Array<{
    at: number
    queued: number
    triggered: number
    nodesInUse: number
    nodesTotal: number
    executorsBusy: number
    executorsTotal: number
  }>
}

export type PersistedState = {
  committed: Array<QueueItem>
  draft: Array<QueueItem> | null
  snapshot: Array<QueueItem> | null
  lock: PersistedLock | null
  paused: boolean
  editing: boolean
  runnerNote: string
  seq: number
  lockSeq: number
  metrics: PersistedMetrics
  knownJobs: Array<KnownJob>
}

const EMPTY_METRICS: PersistedMetrics = {
  enqueued: 0,
  triggered: 0,
  triggeredByJob: {},
  history: [],
}

function stringParams(
  raw: Record<string, string> | undefined,
): Record<string, string> | undefined {
  if (!raw || typeof raw !== 'object') {return undefined}
  const params: Record<string, string> = {}
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value !== 'string') {continue}
    params[key] = value
  }
  return Object.keys(params).length > 0 ? params : undefined
}

function normalizeItem(item: QueueItem): QueueItem {
  return {
    queueId: item.queueId,
    name: item.name,
    labels: [...(item.labels ?? [])],
    params: stringParams(item.params),
    status: item.status,
    enqueuedAt: item.enqueuedAt,
    startedAt: item.startedAt,
    assignedNodeId: item.assignedNodeId,
    jenkinsQueueUrl: item.jenkinsQueueUrl,
    jenkinsBuildNumber: item.jenkinsBuildNumber,
  }
}

function parseKnownJobs(raw: string | null, items: Array<QueueItem>): Array<KnownJob> {
  const byName = new Map<string, Array<string>>()
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as Array<KnownJob>
      if (Array.isArray(parsed)) {
        for (const job of parsed) {
          if (!job?.name) {continue}
          byName.set(job.name, [...(job.labels ?? [])])
        }
      }
    } catch {
      // A corrupt known-jobs blob is ignored. Rows rebuild the catalog below.
    }
  }
  for (const item of items) {
    if (!byName.has(item.name)) {byName.set(item.name, [...item.labels])}
  }
  return [...byName.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, labels]) => ({ name, labels }))
}

function parseMetrics(raw: string | null): PersistedMetrics {
  if (!raw) {return { ...EMPTY_METRICS, triggeredByJob: {} }}
  try {
    const parsed = JSON.parse(raw) as Partial<PersistedMetrics> & {
      triggeredBySet?: Record<string, number>
      triggeredByType?: Record<string, number>
    }
    const byJob =
      parsed.triggeredByJob && typeof parsed.triggeredByJob === 'object'
        ? { ...parsed.triggeredByJob }
        : parsed.triggeredBySet && typeof parsed.triggeredBySet === 'object'
          ? { ...parsed.triggeredBySet }
          : parsed.triggeredByType && typeof parsed.triggeredByType === 'object'
            ? { ...parsed.triggeredByType }
            : {}
    return {
      enqueued: Number(parsed.enqueued) || 0,
      triggered: Number(parsed.triggered) || 0,
      triggeredByJob: byJob,
      history: Array.isArray(parsed.history) ? parsed.history.slice(-120) : [],
    }
  } catch {
    return { ...EMPTY_METRICS, triggeredByJob: {} }
  }
}

const DEFAULT_NOTE =
  'Waiting for REST enqueues. A row runs when a node has every label and a free executor.'
const DEFAULT_SQLITE_PATH = 'data/queuedash.sqlite'

let sqlite: DatabaseSync | null = null
let label = DEFAULT_SQLITE_PATH

export function storeLabel(): string {
  return label
}

export function openStore(): string {
  const pathEnv = process.env.QUEUE_DB_PATH?.trim()
  const resolved = resolve(
    pathEnv && pathEnv.length > 0 ? pathEnv : DEFAULT_SQLITE_PATH,
  )
  try {
    mkdirSync(dirname(resolved), { recursive: true })
    const db = new DatabaseSync(resolved)
    db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS kv (
        key TEXT PRIMARY KEY NOT NULL,
        value TEXT NOT NULL
      );
    `)
    sqlite = db
  } catch (error) {
    logger.error({ err: error, path: resolved }, 'sqlite open failed')
    throw error
  }
  label = resolved
  logger.info({ path: resolved }, 'sqlite open')
  return resolved
}

function requireSqlite(): DatabaseSync {
  if (!sqlite) {throw new Error('SQLite store not opened')}
  return sqlite
}

function getKv(key: string): string | null {
  const row = requireSqlite()
    .prepare('SELECT value FROM kv WHERE key = ?')
    .get(key) as { value: string } | undefined
  return row?.value ?? null
}

function setKv(key: string, value: string): void {
  requireSqlite()
    .prepare(
      `INSERT INTO kv (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    )
    .run(key, value)
}

function delKv(key: string): void {
  requireSqlite().prepare('DELETE FROM kv WHERE key = ?').run(key)
}

function parseItems(raw: string | null): Array<QueueItem> | null {
  if (raw == null) {return null}
  const parsed = JSON.parse(raw) as Array<QueueItem>
  return parsed.map(normalizeItem)
}

export function loadState(): PersistedState {
  const committed = parseItems(getKv('committed')) ?? []
  const draft = parseItems(getKv('draft'))
  const snapshot = parseItems(getKv('snapshot'))
  const lockRaw = getKv('lock')
  const lock = lockRaw ? (JSON.parse(lockRaw) as PersistedLock) : null
  return {
    committed,
    draft,
    snapshot,
    lock,
    paused: getKv('paused') === '1',
    editing: getKv('editing') === '1',
    runnerNote: getKv('runnerNote') ?? DEFAULT_NOTE,
    seq: Number(getKv('seq') ?? '0') || 0,
    lockSeq: Number(getKv('lockSeq') ?? '0') || 0,
    metrics: parseMetrics(getKv('metrics')),
    knownJobs: parseKnownJobs(getKv('knownJobs'), [
      ...committed,
      ...(draft ?? []),
    ]),
  }
}

export function saveState(state: PersistedState): void {
  const tx = requireSqlite()
  tx.exec('BEGIN')
  try {
    setKv('committed', JSON.stringify(state.committed))
    if (state.draft) {setKv('draft', JSON.stringify(state.draft))}
    else {delKv('draft')}
    if (state.snapshot) {setKv('snapshot', JSON.stringify(state.snapshot))}
    else {delKv('snapshot')}
    if (state.lock) {setKv('lock', JSON.stringify(state.lock))}
    else {delKv('lock')}
    setKv('paused', state.paused ? '1' : '0')
    setKv('editing', state.editing ? '1' : '0')
    setKv('runnerNote', state.runnerNote)
    setKv('seq', String(state.seq))
    setKv('lockSeq', String(state.lockSeq))
    setKv('metrics', JSON.stringify(state.metrics))
    setKv('knownJobs', JSON.stringify(state.knownJobs))
    tx.exec('COMMIT')
  } catch (error) {
    tx.exec('ROLLBACK')
    logger.error({ err: error }, 'sqlite persist failed')
    throw error
  }
}

export function clearStore(): void {
  requireSqlite().exec('DELETE FROM kv')
}
