import {
  nextQueueId,
  runnableQueueIds,
  rowHint,
} from './queueVisibility'
import type { QueueItem, NodeView } from '../types'

const handed: QueueItem = {
  queueId: 'q-handed',
  name: 'build',
  labels: ['build'],
  status: 'starting',
  enqueuedAt: '2026-12-16T00:00:00.000Z',
  startedAt: '2026-12-16T00:00:01.000Z',
  assignedNodeId: 'node1',
}
const waitingRow: QueueItem = {
  queueId: 'q-wait',
  name: 'build',
  labels: ['build'],
  status: 'queued',
  enqueuedAt: '2026-12-16T00:00:02.000Z',
}
const node: NodeView = {
  id: 'node1',
  name: 'node1',
  labels: ['build'],
  executors: 2,
  busy: 1,
  free: 1,
  runningQueueIds: ['q-handed'],
}

const waiting = [handed, waitingRow]
const runnable = runnableQueueIds(waiting, [node])
const nextId = nextQueueId(waiting, runnable)
const assignedNextBadges = rowHint(handed, nextId) === 'next' ? 1 : 0
const unassignedNextBadges = rowHint(waitingRow, nextId) === 'next' ? 1 : 0

if (assignedNextBadges !== 0 || runnable.has(handed.queueId)) {
  throw new Error(
    `handed-off row was counted as Next (badges=${assignedNextBadges}, runnable=${[...runnable].join(',')})`,
  )
}
if (unassignedNextBadges !== 1 || nextId !== waitingRow.queueId) {
  throw new Error(
    `unassigned row lost the free executor (badges=${unassignedNextBadges}, nextId=${nextId})`,
  )
}
