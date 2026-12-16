import type { EditEnterResult, EditLock, QueueState } from '../types'

function readEnv(name: string): string {
  const env = (
    import.meta as ImportMeta & { env?: Record<string, string | undefined> }
  ).env
  const value = env?.[name]
  return typeof value === 'string' ? value.replace(/\/$/, '') : ''
}

const API_BASE = readEnv('VITE_API_BASE')

export function claimerTarget(): string {
  return API_BASE || readEnv('VITE_API_PROXY') || 'http://127.0.0.1:3001'
}

function apiUrl(path: string): string {
  return `${API_BASE}${path}`
}

export class ApiConflictError extends Error {
  editLock: EditLock | null

  constructor(message: string, editLock: EditLock | null) {
    super(message)
    this.name = 'ApiConflictError'
    this.editLock = editLock
  }
}

async function post(path: string, body?: unknown): Promise<QueueState> {
  const res = await fetch(apiUrl(path), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const data = (await res.json()) as QueueState & {
    error?: string
    editLock?: EditLock | null
  }
  if (res.status === 409) {
    throw new ApiConflictError(data.error ?? 'Conflict', data.editLock ?? null)
  }
  if (!res.ok) {throw new Error(data.error ?? `HTTP ${res.status}`)}
  return data
}

export async function fetchState(): Promise<QueueState> {
  const res = await fetch(apiUrl('/api/state'))
  if (!res.ok) {throw new Error(`HTTP ${res.status}`)}
  return (await res.json()) as QueueState
}

export async function enterEdit(name: string): Promise<EditEnterResult> {
  const res = await fetch(apiUrl('/api/edit/enter'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name }),
  })
  const data = (await res.json()) as EditEnterResult & {
    error?: string
    editLock?: EditLock | null
  }
  if (res.status === 409) {
    throw new ApiConflictError(data.error ?? 'Conflict', data.editLock ?? null)
  }
  if (!res.ok) {throw new Error(data.error ?? `HTTP ${res.status}`)}
  return data
}

export async function forceEnterEdit(name: string): Promise<EditEnterResult> {
  const res = await fetch(apiUrl('/api/edit/force'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name }),
  })
  const data = (await res.json()) as EditEnterResult & { error?: string }
  if (!res.ok) {throw new Error(data.error ?? `HTTP ${res.status}`)}
  return data
}

export const applyEdit = (token: string) => post('/api/edit/apply', { token })
export const discardEdit = (token: string) =>
  post('/api/edit/discard', { token })
export const reorder = (
  jobName: string,
  orderedIds: Array<string>,
  token: string,
) => post('/api/reorder', { jobName, orderedIds, token })
export const stop = (queueId: string) => post('/api/stop', { queueId })
export const remove = (queueId: string, token: string) =>
  post('/api/remove', { queueId, token })
export const clearStopped = () => post('/api/clear-stopped')

export const enqueue = (name: string, labels: Array<string>) =>
  post('/api/queue', { name, labels })
