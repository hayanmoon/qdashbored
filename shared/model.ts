export type QueueStatus = 'queued' | 'starting' | 'running' | 'stopped'

export type QueueItem = {
  queueId: string
  name: string
  labels: Array<string>
  params?: Record<string, string>
  status: QueueStatus
  enqueuedAt: string
  startedAt?: string
  assignedNodeId?: string
  jenkinsQueueUrl?: string
  jenkinsBuildNumber?: number
}

export type KnownJob = {
  name: string
  labels: Array<string>
}

export type Node = {
  id: string
  name: string
  labels: Array<string>
  executors: number
}

export type NodeView = Node & {
  busy: number
  free: number
  runningQueueIds: Array<string>
}

export type EditLock = {
  holderName: string
  acquiredAt: string
  expiresAt: string
}

export type JobQueue = {
  name: string
  labels: Array<string>
  items: Array<QueueItem>
}

export type MetricsPoint = {
  at: number
  queued: number
  triggered: number
  nodesInUse: number
  nodesTotal: number
  executorsBusy: number
  executorsTotal: number
}

export type JobMetrics = {
  name: string
  queued: number
  running: number
  triggered: number
}

export type DevOpsMetrics = {
  history: Array<MetricsPoint>
  totals: { enqueued: number; triggered: number }
  current: {
    queued: number
    running: number
    nodesInUse: number
    nodesTotal: number
    executorsBusy: number
    executorsTotal: number
    needMoreNodes: boolean
  }
  byJob: Array<JobMetrics>
}

export type QueueState = {
  jobs: Array<JobQueue>
  queue: Array<QueueItem>
  nodes: Array<NodeView>
  metrics: DevOpsMetrics
  paused: boolean
  editing: boolean
  editLock: EditLock | null
  runnerNote: string
  usingMockNodes: boolean
}

export type EditEnterResult = QueueState & { lockToken: string }

export function nodeHasAllLabels(
  nodeLabels: Array<string>,
  required: Array<string>,
): boolean {
  if (required.length === 0) {return false}
  const have = new Set(nodeLabels)
  return required.every((label) => have.has(label))
}
