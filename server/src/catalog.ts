import type { Node } from '../../shared/model.ts'

export type {
  DevOpsMetrics,
  EditEnterResult,
  EditLock,
  JobMetrics,
  JobQueue,
  KnownJob,
  MetricsPoint,
  Node,
  NodeView,
  QueueItem,
  QueueState,
  QueueStatus,
} from '../../shared/model.ts'
export { nodeHasAllLabels } from '../../shared/model.ts'

export const FALLBACK_NODES: Array<Node> = [
  { id: 'node1', name: 'node1', labels: ['pr', 'scan'], executors: 2 },
  { id: 'node2', name: 'node2', labels: ['pr', 'build'], executors: 2 },
  { id: 'node3', name: 'node3', labels: ['build', 'scan'], executors: 2 },
  { id: 'node4', name: 'node4', labels: ['pr', 'build', 'scan'], executors: 2 },
]
